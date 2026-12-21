// Internal persistent admission state. Only trusted bridge lifecycle code may
// call this module; never expose these methods as model-facing tools.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { workspaceFor, workspacesConflict } from './canonical-workspace.mjs';
import { Store } from './store.mjs';
import { beginStage,finishStage } from './auto-flow.mjs';
import { detachedPair,verifiedOffline } from './restart-state.mjs';
import { admitTask, checkpointTask, settleTask, recordTaskModelResponse, recordTaskReroute } from './task-runtime.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const identifier = v => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/[\s\0]/.test(v);
const absolute = v => typeof v === 'string' && path.isAbsolute(v) && !/[\r\n\0]/.test(v);
const validWorkspace = w => w && absolute(w.root) && absolute(w.cwd) && (w.commonDir === null || absolute(w.commonDir));
const sameWorkspace = (a, b) => a.root === b.root && a.cwd === b.cwd && a.commonDir === b.commonDir;
const fail = () => { throw Error('Workspace reservation unavailable'); };
const terminal = new Set(['completed', 'failed', 'interrupted']);
function validate(s) {
  if (s?.version !== 1 || !Array.isArray(s.owners) || !Array.isArray(s.active)) fail();
  const threads = new Set(), ids = new Set(), sessions = new Set();
  for (const o of s.owners) {
    if (!uuid.test(o?.conversationId ?? '') || !identifier(o.threadId) || !validWorkspace(o.workspace) || threads.has(o.threadId)) fail();
    threads.add(o.threadId);
  }
  for (const r of s.active) {
    if (!uuid.test(r?.id ?? '') || !uuid.test(r.conversationId ?? '') || !validWorkspace(r.workspace) ||
        !Number.isSafeInteger(r.revision) || r.revision < 0 || typeof r.uncertain !== 'boolean' ||
        ids.has(r.id) || sessions.has(r.conversationId) ||
        (r.threadId !== null && !identifier(r.threadId)) || (r.turnId !== null && (!identifier(r.turnId) || r.threadId === null))) fail();
    if (r.threadId !== null && !s.owners.some(o => o.threadId === r.threadId && o.conversationId === r.conversationId && sameWorkspace(o.workspace, r.workspace))) fail();
    // Older reservations have no process witness and remain unreleasable by
    // restart diagnostics. Never infer evidence from a PID or elapsed time.
    if (Object.hasOwn(r, 'processWitness')) {
      const w = r.processWitness;
      if (!w || r.threadId === null || !uuid.test(w.generation ?? '') ||
          typeof w.exited !== 'boolean' || (w.exited && !r.uncertain)) fail();
    }
    if (Object.hasOwn(r, 'task') && (!r.task || Object.keys(r.task).length !== 3 ||
        !['taskId','taskRevision','linkCount'].every(k => Object.hasOwn(r.task,k) && Number.isSafeInteger(r.task[k]) && r.task[k] > 0))) fail();
    ids.add(r.id); sessions.add(r.conversationId);
  }
  for (let i = 0; i < s.active.length; i++) for (let j = i + 1; j < s.active.length; j++) {
    if (workspacesConflict(s.active[i].workspace, s.active[j].workspace)) fail();
  }
  return s;
}

export class WorkspaceReservations {
  constructor(policy, taskStore = new Store()) {
    this.policy = policy;
    this.taskStore = taskStore;
    this.file = path.join(policy.base, 'workspace-reservations-v1.json');
    this.lock = this.file + '.lock';
  }
  read() {
    // ENOENT means initial state; malformed or unreadable data is not empty state.
    let raw;
    try { raw = fs.readFileSync(this.file, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return { version: 1, owners: [], active: [] }; throw e; }
    return validate(JSON.parse(raw));
  }
  // Trusted local read/CAS paths can commit a task Store change without
  // rewriting the reservation file. Same exclusion lock as admission.
  withReadLock(fn) {
    fs.mkdirSync(this.policy.base, { recursive: true, mode: 0o700 });
    const fd = fs.openSync(this.lock, 'wx', 0o600);
    try { return fn(this.read()); }
    finally { fs.closeSync(fd); fs.unlinkSync(this.lock); }
  }
  transaction(fn, afterPersist = null) {
    fs.mkdirSync(this.policy.base, { recursive: true, mode: 0o700 });
    // Single global exclusion domain: hashing each root separately would miss
    // nested workspaces and linked Git worktrees. Never reap a lock by age/PID.
    const fd = fs.openSync(this.lock, 'wx', 0o600);
    try {
      const s = this.read(), result = fn(s);
      validate(s);
      const tmp = this.file + '.' + randomUUID() + '.tmp';
      let out;
      try {
        out = fs.openSync(tmp, 'wx', 0o600);
        fs.writeFileSync(out, JSON.stringify(s, null, 2) + '\n');
        fs.fsyncSync(out);
        fs.closeSync(out); out = undefined;
        fs.renameSync(tmp, this.file);
        // POSIX directory sync makes the rename durable. Windows does not offer
        // portable directory fsync via Node; this is process-crash, not power-loss assurance there.
        if (process.platform !== 'win32') {
          const dir = fs.openSync(this.policy.base, 'r');
          try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
        }
      } finally {
        if (out !== undefined) fs.closeSync(out);
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      }
      // Still under the reservation lock. Post-write projections cannot
      // roll back the authoritative reservation if the task Store is busy.
      if(afterPersist)afterPersist(structuredClone(result));
      return structuredClone(result);
    } finally { fs.closeSync(fd); fs.unlinkSync(this.lock); }
  }
  // revision must be the revision captured by receipt consumption, not a fresh
  // policy read. Lock order is session policy -> global reservations, never reversed.
  reserve({ conversationId, revision, cwd, threadId = null, taskSelection, sandbox }) {
    let reservation;
    this.policy.withReadLock(conversationId, p => {
      if (!p.observed || p.mode !== 'hybrid' || p.revision !== revision) fail();
      reservation = this.transaction(s => {
        const owner = threadId === null ? null : s.owners.find(o => o.threadId === threadId);
        if (threadId !== null && (!owner || owner.conversationId !== p.id)) fail();
        const workspace = workspaceFor(p.cwd, cwd ?? owner?.workspace.cwd);
        if (owner && !sameWorkspace(owner.workspace, workspace)) fail();
        if (s.active.some(r => r.conversationId === p.id || workspacesConflict(r.workspace, workspace))) fail();
        const r = { id: randomUUID(), conversationId: p.id, revision, workspace, threadId, turnId: null, uncertain: false };
        if (p.governanceEnabled === true) r.task = admitTask(this.taskStore,r,taskSelection,sandbox,p.modelPreference??null);
        else if (taskSelection !== undefined) fail();
        beginStage(s,p,r);
        s.active.push(r);
        return r;
      });
    });
    // This reservation is the linearization point for a new dispatch. A disable
    // after it must preserve this admitted operation. Any ambiguous failure after
    // admission retains exclusion until trusted reconciliation.
    return reservation;
  }
  active(s, id) { return s.active.find(r => r.id === id) ?? fail(); }
  // Called only with the actual thread/start response associated with this
  // reservation. A model-supplied thread ID or report is not an ownership source.
  bindThread(id, threadId) {
    return this.transaction(s => {
      const r = this.active(s, id);
      if (!identifier(threadId) || r.threadId !== null || s.owners.some(o => o.threadId === threadId)) fail();
      r.threadId = threadId;
      s.owners.push({ conversationId: r.conversationId, threadId, workspace: r.workspace });
      return r;
    });
  }
  // The exact owned reservation must still exist when recording the reply.
  recordTaskModelResponse(id,method,response) {
    return this.withReadLock(s=>recordTaskModelResponse(this.taskStore,this.active(s,id),method,response));
  }
  recordTaskReroute(id,params) {
    return this.withReadLock(s=>recordTaskReroute(this.taskStore,this.active(s,id),params));
  }
  bindTurn(id, threadId, turnId) {
    return this.transaction(s => {
      const r = this.active(s, id);
      if (r.threadId === null || r.threadId !== threadId || !identifier(turnId) || r.turnId !== null) fail();
      r.turnId = turnId;
      return r;
    }, r => { if(r.task)checkpointTask(this.taskStore,r); });
  }
  // Internal exact request-bound process identity. An exit event is only a
  // necessary condition for a future explicit recovery, not a settlement.
  bindProcessGeneration(id, threadId, generation, processes) {
    return this.transaction(s => {
      const r = this.active(s, id);
      if (r.threadId === null || r.threadId !== threadId || r.turnId !== null ||
          r.uncertain || Object.hasOwn(r, 'processWitness') || !uuid.test(generation ?? '')) fail();
      r.processWitness = { generation, exited: false };
      if(processes)r.originProcesses={...processes};
      return r;
    });
  }
  recordProcessExit(id, threadId, generation) {
    return this.transaction(s => {
      const r = this.active(s, id);
      if (r.threadId !== threadId || !r.processWitness || r.processWitness.generation !== generation ||
          r.processWitness.exited) fail();
      r.processWitness.exited = true;
      r.uncertain = true;
      return r;
    }, r => { if(r.task)checkpointTask(this.taskStore,r); });
  }
  markUncertain(id) {
    return this.transaction(s => { const r = this.active(s, id); r.uncertain = true; return r; },
      r => { if(r.task)checkpointTask(this.taskStore,r); });
  }
  // Only the trusted exact turn terminal event may release. Neither disabling a
  // conversation, process exit, elapsed time, nor an MCP result error is terminal evidence.
  settle(id, threadId, turnId, status) {
    return this.transaction(s => {
      const r = this.active(s, id);
      if (r.turnId === null || r.threadId !== threadId || r.turnId !== turnId || !terminal.has(status)) fail();
      if (r.task) settleTask(this.taskStore,r,status);
      finishStage(s,r,status);
      s.active = s.active.filter(x => x !== r);
      return r;
    });
  }
  // Internal recovery coordinator only. Must be called after a trusted local
  // confirmation and fresh read-only terminal observation of this exact
  // snapshot. Both policy and reservation are checked under their locks.
  settleRecovered({ conversationId, revision, snapshot, status, panel = false }) {
    if (!snapshot?.active || !terminal.has(status)) fail();
    let settled;
    this.policy.mutate(conversationId, p => {
      if (!p.observed || p.revision !== revision) fail();
      settled = this.transaction(s => {
        const owner = s.owners.find(o => o.conversationId === p.id && o.threadId === snapshot.threadId);
        const active = s.active.find(r => r.threadId === snapshot.threadId);
        const witnessed = active?.uncertain && active.processWitness?.exited === true;
        if (!owner || !active || !active.turnId ||
            !(witnessed || (panel && (detachedPair(active)||verifiedOffline(active)))) ||
            !isDeepStrictEqual({ ...owner, active }, snapshot)) fail();
        if (active.task) settleTask(this.taskStore,active,status);
        // Reconciliation never generates a completion wake or repeats an old stage.
        finishStage(s,{...active,uncertain:true},status);
        s.lastRecovery??={};
        s.lastRecovery[p.id]={id:active.id,thread:active.threadId,turn:active.turnId,status,at:Date.now()};
        s.active = s.active.filter(r => r !== active);
        return active;
      });
      if(p.delivery==='auto'){
        const {automation,...rest}=p;
        return {...rest,delivery:'economy'};
      }
      return p;
    });
    return settled;
  }
  // Ownership is independent of mode; reconciliation may inspect owned work
  // when native. This lookup alone never authorizes a protocol operation.
  owned(conversationId, threadId) {
    const p = this.policy.read(conversationId);
    if (!p.observed) fail();
    const s = this.read();
    const owner = s.owners.find(o => o.threadId === threadId && o.conversationId === p.id);
    if (!owner) fail();
    return { ...owner, active: s.active.find(r => r.threadId === threadId) ?? null };
  }
}
