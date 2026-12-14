// Assembled POSIX CI only: original pinned server schemas and handlers, real SDK
// and Bridge/AppServer, offline fake Codex. Never changes production entrypoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionPolicy } from './session-policy.mjs';
import { WorkspaceReservations } from './workspace-reservations.mjs';
import { Store } from './store.mjs';
import { TaskSessionLinks } from './task-session-links.mjs';
import { authorizeHook, RECEIPT_KEY } from './dispatch-boundary.mjs';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeGuardedFixture(fixture) {
  let source = fs.readFileSync('upstream-test-server.mjs', 'utf8');
  const once = (a, b) => { assert.equal(source.split(a).length, 2, 'pinned server anchor changed'); source = source.replace(a, b); };
  assert.equal(source.split('server.registerTool(').length, 12);
  source = source.replaceAll('server.registerTool(', 'registerGuardedTool(');
  once('const json = ', [
    "import { BridgeStartGuard } from './research-governance/bridge-start-guard.mjs';",
    "import { SessionPolicy } from './research-governance/session-policy.mjs';",
    "import { WorkspaceReservations } from './research-governance/workspace-reservations.mjs';",
    'const policy = new SessionPolicy();',
    // Test-only presenter, deliberately not the real Windows dialog.
    "const guard = new BridgeStartGuard(bridge, policy, new WorkspaceReservations(policy), { requireExplicitProfile: false, userPresenter: async p => {",
    "  if (p.kind !== 'recovery') return p.kind === 'command' ? { decision: 'accept' } : { answers: { color: 'fixture-user-answer' } };",
    "  const gate = process.env.AGY_FIXTURE_RECOVERY_GATE;",
    "  if (gate) {",
    "    const io = await import('node:fs');",
    "    io.writeFileSync(gate + '.ready', '', { flag: 'wx' });",
    "    for (let i = 0; i < 160 && !io.existsSync(gate + '.release'); i++) await new Promise(r => setTimeout(r, 50));",
    "    if (!io.existsSync(gate + '.release')) throw Error('fixture confirmation timeout');",
    "  }",
    "  return { decision: 'release' };",
    "} });",
    'const registerGuardedTool = (name, config, handler) => server.registerTool(name, config, guard.wrap(name, handler));',
    'const json = '
  ].join('\n'));
  // Match the production selector's strict shape for governed recovery fixtures.
  once("      prompt: z.string().min(1).describe('Instructions for Codex.", "      agy_task: z.object({taskId:z.number().int().positive(),taskRevision:z.number().int().positive(),linkCount:z.number().int().positive()}).strict().optional(),\n      prompt: z.string().min(1).describe('Instructions for Codex.");
  once('await server.connect(new StdioServerTransport());', [
    "registerGuardedTool('codex_recover', { description: 'Request explicit local confirmation to release an uncertain owned reservation; does not stop writers.', inputSchema: { thread_id: z.string() } }, () => { throw Error('Guard required'); });",
    'await server.connect(guard.transport(new StdioServerTransport()));'
  ].join('\n'));
  fs.writeFileSync(fixture, source, { flag: 'wx' });
}

test('assembled guarded server executes original run/review callbacks with real SDK and fake Codex', { timeout: 25000 }, async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-bridge-'));
  const cwd = fs.realpathSync.native(base), state = path.join(cwd, 'state');
  const policy = new SessionPolicy(state), reservations = new WorkspaceReservations(policy);
  for (const id of [A, B]) { policy.observe(id, cwd); policy.setMode(id, 'hybrid', 0); }
  const fixture = path.resolve('guarded-test-server.mjs');
  makeGuardedFixture(fixture);
  // Extend only this test's temporary copy of the pinned fake catalog with
  // the current official wire model field. Keep vendor and upstream tests intact.
  const fake = path.join(base, 'profile-fake-codex.mjs');
  const fakeSource = fs.readFileSync('test/fake-codex.mjs', 'utf8');
  const modelAnchor = "data: [{ id: 'fake-model', displayName: 'Fake'";
  assert.equal(fakeSource.split(modelAnchor).length, 2);
  fs.writeFileSync(fake, fakeSource.replace(modelAnchor, "data: [{ id: 'fake-model', model: 'fake-model', displayName: 'Fake'"), { mode: 0o755 });
  const child = spawn(process.execPath, [fixture], { env: { ...process.env,
    AGY_RESEARCH_SESSION_HOME: state, CODEX_BIN: fake, CODEX_SANDBOX: 'workspace-write',
    CODEX_APPROVAL: 'on-request', CODEX_WAIT_SECONDS: '2', CODEX_RPC_TIMEOUT_MS: '5000' } });
  const pending = new Map(); let seq = 0, buffer = '', stderr = '';
  child.stderr.setEncoding('utf8'); child.stderr.on('data', s => { stderr += s; });
  child.stdout.setEncoding('utf8'); child.stdout.on('data', s => {
    buffer += s; let n;
    while ((n = buffer.indexOf('\n')) >= 0) {
      const reply = JSON.parse(buffer.slice(0, n)); buffer = buffer.slice(n + 1);
      const p = pending.get(reply.id);
      if (p) { pending.delete(reply.id); p.resolve(reply); }
    }
  });
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.on('exit', () => { for (const p of pending.values()) p.reject(Error('fixture exited: ' + stderr)); pending.clear(); });
  t.after(async () => {
    child.stdin.end(); child.kill(); await exited;
    fs.rmSync(fixture, { force: true }); fs.rmSync(base, { recursive: true, force: true });
  });
  const write = obj => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject }); write({ id, method, params });
  });
  const call = (name, args) => request('tools/call', { name, arguments: args });
  const issue = (name, args, session = A, lazy = false) => {
    const hook = authorizeHook(policy, { hookEventName: 'PreToolUse', conversationId: session, cwd, toolCall: {
      id: 'fixture-' + (++seq), name: lazy ? 'call_mcp_tool' : 'mcp_codex_bridge_' + name,
      args: lazy ? { ServerName: 'codex_bridge', ToolName: name, Arguments: args } : args
    } });
    assert.equal(hook.decision, 'allow');
    return lazy ? hook.overwrite.Arguments : { ...args, ...hook.overwrite };
  };
  const success = r => {
    assert.ok(r.result && !r.result.isError, JSON.stringify(r) + stderr);
    return JSON.parse(r.result.content[0].text);
  };
  const denied = r => assert.ok(r.error || r.result?.isError, JSON.stringify(r));
  // Upstream wait() may return immediately on pending user input. An interrupt
  // RPC acknowledgement is not a terminal notification. Poll explicit owned
  // status, bounded to avoid hiding a missing terminal event or leaking receipts.
  const awaitInterrupted = async (report, active) => {
    for (let attempt = 0; attempt <= 8; attempt++) {
      assert.equal(report.thread_id, active.threadId);
      assert.equal(report.turn_id, active.turnId);
      if (report.status === 'interrupted') {
        assert.equal(report.agy_reservation_state, 'none');
        assert.equal(reservations.read().active.length, 0);
        return;
      }
      assert.ok(['inProgress', 'waitingForInput'].includes(report.status), JSON.stringify(report));
      assert.notEqual(report.agy_reservation_state, 'uncertain');
      if (attempt === 8) break;
      await delay(250);
      [report] = success(await call('codex_status', issue('codex_status', { thread_ids: [active.threadId] })));
    }
    assert.fail('Exact interrupted terminal report was not observed: ' + JSON.stringify(report));
  };
  assert.ok((await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fixture', version: '0.1.0' } })).result);
  write({ method: 'notifications/initialized' });
  const run = { cwd, prompt: 'echo guarded', wait_seconds: 2 };
  denied(await call('codex_run', run));
  denied(await call('codex_run', issue('codex_run', { ...run, prompt: 7 })));
  assert.equal(reservations.read().active.length, 0);
  const receipt = issue('codex_run', run);
  const reply = await call('codex_run', receipt), report = success(reply);
  assert.equal(report.status, 'completed');
  assert.ok(!JSON.stringify(reply).includes(receipt[RECEIPT_KEY].nonce));
  assert.equal(reservations.read().active.length, 0);
  const thread = reservations.read().owners[0].threadId;
  assert.equal(reservations.owned(A, thread).workspace.cwd, cwd);
  denied(await call('codex_run', receipt));
  denied(await call('codex_run', issue('codex_run', { thread_id: thread, prompt: 'echo denied' }, B)));
  const next = success(await call('codex_run', issue('codex_run', { thread_id: thread, prompt: 'echo continued', wait_seconds: 2 }, A, true)));
  assert.equal(next.status, 'completed'); assert.equal(reservations.read().owners.length, 1);
  const review = success(await call('codex_review', issue('codex_review', { cwd, wait_seconds: 2 })));
  assert.equal(review.status, 'completed'); assert.equal(reservations.read().owners.length, 2);
  assert.equal(reservations.read().active.length, 0);
  denied(await call('codex_status', {}));
  const slow = success(await call('codex_run', issue('codex_run', { cwd, prompt: 'slow', wait_seconds: 0 })));
  assert.equal(slow.status, 'inProgress');
  const pendingStart = reservations.read().active[0]; assert.ok(pendingStart.turnId);
  policy.setMode(A, 'native', 1);
  denied(await call('codex_run', issue('codex_run', run, B)));
  assert.equal(reservations.read().active[0].id, pendingStart.id);
  const tid = pendingStart.threadId;
  // No implicit report enumeration, even with a valid native-mode receipt.
  denied(await call('codex_status', issue('codex_status', {})));
  denied(await call('codex_status', issue('codex_status', { thread_ids: [tid] }, B)));
  denied(await call('codex_wait', issue('codex_wait', { thread_id: tid, thread_ids: [tid], wait_seconds: 0 })));
  const status = success(await call('codex_status', issue('codex_status', { thread_ids: [tid] })));
  assert.equal(status[0].thread_id, tid);
  assert.equal(status[0].agy_reservation_state, 'active');
  const wait = success(await call('codex_wait', issue('codex_wait', { thread_id: tid, wait_seconds: 0 }, A, true)));
  assert.equal(wait.status, 'inProgress');
  // Generic MCP cancellation carries no trusted host conversation. It must
  // neither cancel the SDK wait nor interrupt the admitted Codex turn. A
  // different request reusing the live wire ID must not poison its response.
  const waiting = call('codex_wait', issue('codex_wait', { thread_id: tid, wait_seconds: 1 }));
  const waitId = seq;
  write({ method: 'notifications/cancelled', params: { requestId: waitId, reason: 'unscoped fixture cancellation' } });
  write({ id: waitId, method: 'tools/call', params: {
    name: 'codex_interrupt', arguments: issue('codex_interrupt', { thread_id: tid }, B)
  } });
  const waited = success(await waiting);
  assert.equal(waited.thread_id, tid);
  assert.equal(waited.status, 'inProgress');
  assert.equal(waited.agy_reservation_state, 'active');
  assert.equal(reservations.read().active[0].id, pendingStart.id);
  assert.equal(authorizeHook(policy, { hookEventName: 'PreToolUse', conversationId: A, cwd, toolCall: {
    id: 'native-steer', name: 'mcp_codex_bridge_codex_steer', args: { thread_id: tid, prompt: 'deny' }
  } }).decision, 'deny');
  denied(await call('codex_interrupt', issue('codex_interrupt', { thread_id: tid }, B)));
  const stopped = success(await call('codex_interrupt', issue('codex_interrupt', { thread_id: tid })));
  await awaitInterrupted(stopped, pendingStart);
  policy.setMode(A, 'hybrid', 2);
  const another = success(await call('codex_run', issue('codex_run', { thread_id: tid, prompt: 'slow', wait_seconds: 0 })));
  assert.equal(another.status, 'inProgress');
  denied(await call('codex_steer', issue('codex_steer', { thread_id: tid, prompt: 'foreign', wait_seconds: 0 }, B)));
  const steered = success(await call('codex_steer', issue('codex_steer', { thread_id: tid, prompt: 'owned', wait_seconds: 2 })));
  assert.equal(steered.status, 'completed'); assert.equal(steered.agy_reservation_state, 'none');
  assert.equal(reservations.read().active.length, 0);
  // Both normal and early server requests must correlate with the exact turn.
  for (const prompt of ['approve', 'approve-early']) {
    const approval = success(await call('codex_run', issue('codex_run', { thread_id: tid, prompt, wait_seconds: 2 })));
    assert.equal(approval.status, 'waitingForInput');
    const request_id = approval.pending_requests[0].request_id;
    assert.match(request_id, /^[a-f0-9-]{36}$/);
    denied(await call('codex_respond', { request_id, decision: 'decline' }));
    denied(await call('codex_respond', issue('codex_respond', { request_id, decision: 'decline' }, B)));
    for (const decision of ['accept', 'acceptForSession']) {
      denied(await call('codex_respond', issue('codex_respond', { request_id, decision })));
    }
    const rev = policy.read(A).revision;
    policy.setMode(A, 'native', rev);
    const decline = success(await call('codex_respond', issue('codex_respond', { request_id, decision: 'decline', wait_seconds: 2 })));
    assert.equal(decline.status, 'completed'); assert.equal(decline.latest_message, 'decision=decline');
    assert.equal(decline.agy_reservation_state, 'none');
    denied(await call('codex_respond', issue('codex_respond', { request_id, decision: 'decline' })));
    policy.setMode(A, 'hybrid', rev + 1);
  }
  const approved = success(await call('codex_run', issue('codex_run', { thread_id: tid, prompt: 'approve', wait_seconds: 2 })));
  assert.equal(approved.status, 'waitingForInput');
  const approveId = approved.pending_requests[0].request_id;
  denied(await call('codex_respond', issue('codex_respond', { request_id: approveId }, B)));
  denied(await call('codex_respond', issue('codex_respond', { request_id: approveId, decision: 'accept' })));
  const confirmed = success(await call('codex_respond', issue('codex_respond', { request_id: approveId, wait_seconds: 2 })));
  assert.equal(confirmed.status, 'completed'); assert.equal(confirmed.latest_message, 'decision=accept');
  assert.equal(confirmed.agy_reservation_state, 'none');
  denied(await call('codex_respond', issue('codex_respond', { request_id: approveId })));
  const question = success(await call('codex_run', issue('codex_run', { thread_id: tid, prompt: 'ask', wait_seconds: 2 })));
  assert.equal(question.status, 'waitingForInput');
  denied(await call('codex_respond', issue('codex_respond', { request_id: question.pending_requests[0].request_id, answers: { color: 'red' } })));
  const questionActive = reservations.read().active[0];
  assert.equal(questionActive.threadId, tid);
  assert.equal(questionActive.turnId, question.turn_id);
  const cancel = success(await call('codex_interrupt', issue('codex_interrupt', { thread_id: tid })));
  await awaitInterrupted(cancel, questionActive);
  const q2 = success(await call('codex_run', issue('codex_run', { thread_id: tid, prompt: 'ask', wait_seconds: 2 })));
  assert.equal(q2.status, 'waitingForInput');
  const questionId = q2.pending_requests[0].request_id;
  denied(await call('codex_respond', issue('codex_respond', { request_id: questionId, answers: { color: 'red' } })));
  const answered = success(await call('codex_respond', issue('codex_respond', { request_id: questionId, wait_seconds: 2 }, A, true)));
  assert.equal(answered.status, 'completed'); assert.equal(answered.latest_message, 'answer=fixture-user-answer');
  assert.equal(answered.agy_reservation_state, 'none');
  // Persist through the internal CAS only (no public picker save yet).
  // Confirm actual wire values via the pinned fake's inspect-meta prompt.
  policy.setModelPreference(A, { model: 'fake-model', effort: 'low' }, policy.read(A).revision);
  denied(await call('codex_run', issue('codex_run', { ...run, model: 'fake-model' })));
  denied(await call('codex_review', issue('codex_review', { cwd, wait_seconds: 2 })));
  assert.equal(reservations.read().active.length, 0);
  const exact = success(await call('codex_run', issue('codex_run', { cwd, prompt: 'inspect-meta', wait_seconds: 2 })));
  assert.equal(exact.status, 'completed');
  const firstMeta = JSON.parse(exact.latest_message).meta;
  assert.equal(firstMeta.startModel, 'fake-model');
  assert.equal(firstMeta.startEffort, 'low');
  assert.equal(firstMeta.lastTurnParams.model, 'fake-model');
  assert.equal(firstMeta.lastTurnParams.effort, 'low');
  policy.setModelPreference(A, { model: 'fake-model', effort: 'medium' }, policy.read(A).revision);
  const reuse = success(await call('codex_run', issue('codex_run', { thread_id: exact.thread_id, prompt: 'inspect-meta', wait_seconds: 2 })));
  assert.equal(reuse.thread_id, exact.thread_id);
  const reuseMeta = JSON.parse(reuse.latest_message).meta;
  assert.equal(reuseMeta.lastTurnParams.model, 'fake-model');
  assert.equal(reuseMeta.lastTurnParams.effort, 'medium');
  policy.setModelPreference(B, { model: 'absent-fixture-model', effort: 'low' }, policy.read(B).revision);
  denied(await call('codex_run', issue('codex_run', run, B)));
  assert.equal(reservations.read().active.length, 0);
});


// Separate actual MCP/SDK bridge processes and separate fake AppServer
// processes. The fake history file is independent of the durable guard state.
for (const scenario of ['bridge shutdown', 'observed child exit', 'same bridge recovery', 'cross bridge confirmation race', 'governed witnessed recovery']) {
const exitChildFirst = scenario !== 'bridge shutdown';
const keepFirst = scenario === 'same bridge recovery' || scenario === 'cross bridge confirmation race';
const race = scenario === 'cross bridge confirmation race';
const governed = scenario === 'governed witnessed recovery';
test('assembled owned restart and recovery (' + scenario + ')', { timeout: 25000 }, async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-restart-'));
  const cwd = fs.realpathSync.native(base), state = path.join(cwd, 'state');
  const history = path.join(cwd, 'fake-history.json'), trace = path.join(cwd, 'fake-rpc.log');
  const taskHome=path.join(cwd,'tasks'), store=new Store(taskHome);
  const policy = new SessionPolicy(state), reservations = new WorkspaceReservations(policy,store);
  for (const id of [A, B]) { policy.observe(id, cwd); policy.setMode(id, 'hybrid', 0); }
  const fixture = path.resolve('guarded-restart-test-server-' + scenario.replaceAll(' ', '-') + '.mjs');
  const gate = path.join(cwd, 'fixture-confirmation');
  const exitMarker = path.join(cwd, 'fixture-exit');
  const fake = path.join(cwd, 'fake-codex.mjs');
  const clients = [];
  t.after(async () => {
    for (const client of clients) await client.close();
    fs.rmSync(fixture, { force: true });
    fs.rmSync(base, { recursive: true, force: true });
  });
  makeGuardedFixture(fixture);
  fs.copyFileSync(new URL('./fake-restart-codex.mjs', import.meta.url), fake);
  fs.chmodSync(fake, 0o755);
  let hookSeq = 0;
  const issue = (name, args, session = A, lazy = false) => {
    const hook = authorizeHook(policy, { hookEventName: 'PreToolUse', conversationId: session, cwd, toolCall: {
      id: 'restart-fixture-' + (++hookSeq), name: lazy ? 'call_mcp_tool' : 'mcp_codex_bridge_' + name,
      args: lazy ? { ServerName: 'codex_bridge', ToolName: name, Arguments: args } : args
    } });
    assert.equal(hook.decision, 'allow');
    return lazy ? hook.overwrite.Arguments : { ...args, ...hook.overwrite };
  };
  const methods = () => fs.readFileSync(trace, 'utf8').trim().split('\n');
  const denied = r => assert.ok(r.error || r.result?.isError, JSON.stringify(r));
  const success = r => {
    assert.ok(r.result && !r.result.isError, JSON.stringify(r));
    return JSON.parse(r.result.content[0].text);
  };
  async function launch(recoveryGate = '') {
    const child = spawn(process.execPath, [fixture], { env: { ...process.env,
      AGY_FIXTURE_RECOVERY_GATE: recoveryGate, AGY_RESEARCH_HOME: taskHome,
      AGY_RESEARCH_SESSION_HOME: state, CODEX_BIN: fake, CODEX_SANDBOX: 'workspace-write',
      CODEX_APPROVAL: 'on-request', CODEX_WAIT_SECONDS: '2', CODEX_RPC_TIMEOUT_MS: '5000',
      AGY_FIXTURE_HISTORY: history, AGY_FIXTURE_TRACE: trace, AGY_FIXTURE_EXIT_MARKER: exitMarker } });
    let seq = 0, buffer = '', stderr = '';
    const pending = new Map();
    const exited = new Promise(resolve => child.once('exit', resolve));
    const failPending = error => { for (const p of pending.values()) p.reject(error); pending.clear(); };
    child.on('exit', () => failPending(Error('restart bridge exited: ' + stderr)));
    child.on('error', failPending);
    child.stdin.on('error', failPending);
    child.stderr.setEncoding('utf8'); child.stderr.on('data', s => { stderr += s; });
    child.stdout.setEncoding('utf8'); child.stdout.on('data', s => {
      buffer += s; let n;
      while ((n = buffer.indexOf('\n')) >= 0) {
        const reply = JSON.parse(buffer.slice(0, n)); buffer = buffer.slice(n + 1);
        const p = pending.get(reply.id);
        if (p) { pending.delete(reply.id); p.resolve(reply); }
      }
    });
    const send = obj => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
    const request = (method, params) => new Promise((resolve, reject) => {
      const id = ++seq; pending.set(id, { resolve, reject }); send({ id, method, params });
    });
    const client = {
      call: (name, args) => request('tools/call', { name, arguments: args }),
      close: async () => {
        if (child.exitCode === null && child.signalCode === null) { child.stdin.end(); child.kill(); }
        await exited;
      }
    };
    clients.push(client);
    assert.ok((await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'restart-fixture', version: '0.1.0' } })).result);
    send({ method: 'notifications/initialized' });
    return client;
  }
  const first = await launch(race ? gate : '');
  const selector={taskId:1,taskRevision:1,linkCount:1};
  if(governed){
    store.plan(cwd,'main',{goal:'Recover fixture',scope:'test only',checks:'offline checks',
      outOfScope:'other files',allowedOperations:'inspect',stopConditions:'uncertainty'});
    const links=new TaskSessionLinks(policy,reservations,store,async p=>({decision:
      p.kind==='governance-opt-in'?'change-governance':p.kind==='governance-link'?'link-task':'approve-task-scope'}));
    await links.setEnabled({conversationId:A,policyRevision:1,enabled:true});
    await links.link({conversationId:A,policyRevision:2,...selector,linkCount:0,threadId:null,
      checkpoint:'plan',evidence:'none',remaining:'recover'});
    await links.approve({conversationId:A,policyRevision:2,...selector});
  }
  const run = { cwd, prompt: 'offline restart fixture', wait_seconds: 0,
    ...(governed?{sandbox:'workspace-write',agy_task:selector}:{}) };
  const started = success(await first.call('codex_run', issue('codex_run', run)));
  assert.equal(started.status, 'inProgress');
  const [active] = reservations.read().active;
  const persisted = JSON.parse(fs.readFileSync(history, 'utf8'));
  assert.equal(active.threadId, persisted.thread.id);
  assert.equal(active.turnId, persisted.turn.id);
  assert.match(active.processWitness.generation, /^[0-9a-f-]{36}$/);
  assert.equal(active.processWitness.exited, false);
  assert.deepEqual(methods(), ['initialize', 'thread/start', 'turn/start']);
  if(governed){
    assert.deepEqual(active.task,selector);
    assert.equal(store.status(cwd).tasks[0].governance.runtime.reservationId,active.id);
  }
  policy.setMode(A, 'native', policy.read(A).revision);
  const args = { thread_ids: [active.threadId] };
  const prefix = ['initialize', 'thread/start', 'turn/start'];
  if (exitChildFirst) {
    fs.writeFileSync(exitMarker, '', { flag: 'wx' });
    // The original bridge must remain alive long enough to persist the actual
    // ChildProcess exit event. Wait for evidence, not an arbitrary sleep.
    let witnessed;
    for (let attempt = 0; attempt < 80; attempt++) {
      witnessed = reservations.read().active[0];
      assert.equal(witnessed.id, active.id);
      if (witnessed.processWitness?.exited === true) break;
      await delay(50);
    }
    assert.deepEqual(witnessed.processWitness, { generation: active.processWitness.generation, exited: true });
    assert.equal(witnessed.uncertain, true);
    denied(await first.call('codex_run', issue('codex_run', run, B)));
    denied(await first.call('codex_interrupt', issue('codex_interrupt', { thread_id: active.threadId })));
    assert.deepEqual(methods(), prefix);
    // The same MCP bridge can still answer an owned read-only status call via
    // a fresh AppServer; no history-based release or stale local report.
    const [same] = success(await first.call('codex_status', issue('codex_status', args)));
    assert.equal(same.agy_recovery_state, 'exact_terminal_observed');
    assert.equal(same.agy_reservation_state, 'uncertain');
    assert.equal(same.turn_id, active.turnId);
    assert.deepEqual(reservations.read().active, [witnessed]);
    prefix.push('initialize', 'thread/read', 'thread/turns/list');
    assert.deepEqual(methods(), prefix);
  }
  if (!keepFirst) await first.close();
  const afterExit = reservations.read().active[0];
  assert.equal(afterExit.id, active.id);
  assert.equal(afterExit.uncertain, true);

  if (exitChildFirst) assert.deepEqual(afterExit.processWitness, { generation: active.processWitness.generation, exited: true });
  const second = await launch();
  denied(await second.call('codex_status', args));
  denied(await second.call('codex_status', issue('codex_status', args, B)));
  denied(await second.call('codex_wait', issue('codex_wait', { thread_id: active.threadId, wait_seconds: 0 })));
  denied(await second.call('codex_interrupt', issue('codex_interrupt', { thread_id: active.threadId })));
  denied(await second.call('codex_run', issue('codex_run', run, B)));
  assert.deepEqual(methods(), prefix);
  const reply = await second.call('codex_status', issue('codex_status', args, A, true));
  const [report] = success(reply);
  assert.equal(report.thread_id, active.threadId);
  assert.equal(report.turn_id, active.turnId);
  assert.equal(report.status, 'unknown');
  assert.equal(report.agy_reservation_state, 'uncertain');
  assert.equal(report.agy_recovery_state, 'exact_terminal_observed');
  assert.equal(report.agy_observed_terminal_status, 'completed');
  assert.ok(!JSON.stringify(reply).includes('PRIVATE_FIXTURE_METADATA'));
  assert.deepEqual(reservations.read().active, [afterExit]);
  prefix.push('initialize', 'thread/read', 'thread/turns/list');
  assert.deepEqual(methods(), prefix);

  // Fixture-controlled mismatching latest turn and non-idle runtime: neither
  // may be interpreted as terminal evidence, even with an owned receipt.
  fs.writeFileSync(history, JSON.stringify({ ...persisted, turn: { ...persisted.turn, id: 'different-turn' } }));
  const [wrong] = success(await second.call('codex_status', issue('codex_status', args)));
  assert.equal(wrong.agy_recovery_state, 'exact_turn_not_observed');
  fs.writeFileSync(history, JSON.stringify({ ...persisted, thread: { ...persisted.thread, status: { type: 'active' } } }));
  const [busy] = success(await second.call('codex_status', issue('codex_status', args)));
  assert.equal(busy.agy_recovery_state, 'runtime_not_idle');
  assert.deepEqual(methods().slice(prefix.length), ['thread/read', 'thread/turns/list', 'thread/read']);
  assert.deepEqual(reservations.read().active, [afterExit]);
  denied(await second.call('codex_run', issue('codex_run', run, B)));
  const recover = { thread_id: active.threadId };
  denied(await second.call('codex_recover', recover));
  denied(await second.call('codex_recover', issue('codex_recover', recover, B)));
  denied(await second.call('codex_recover', issue('codex_recover', { ...recover, decision: 'release' })));
  denied(await second.call('codex_recover', issue('codex_recover', recover))); // non-idle
  assert.deepEqual(reservations.read().active, [afterExit]);
  fs.writeFileSync(history, JSON.stringify(persisted));
  if(governed){
    const pendingTask=store.status(cwd).tasks[0];
    assert.equal(pendingTask.status,'uncertain');
    assert.deepEqual(pendingTask.governance.runtime.checkpoint,
      {threadId:active.threadId,turnId:active.turnId,status:'uncertain',at:pendingTask.governance.runtime.checkpoint.at});
    assert.equal(pendingTask.governance.runtime.terminal,undefined);
    assert.equal(pendingTask.governance.acceptance,null);
  }
  if (exitChildFirst) {
    const winner = scenario === 'same bridge recovery' ? first : second;
    // In the race case, keep the original bridge's local confirmation pending
    // while another independently assembled bridge settles the same snapshot.
    let pending;
    if (race) {
      pending = first.call('codex_recover', issue('codex_recover', recover));
      // Attach a handler immediately in case fixture shutdown rejects it.
      pending.catch(() => {});
      for (let i = 0; i < 80 && !fs.existsSync(gate + '.ready'); i++) await delay(50);
      assert.ok(fs.existsSync(gate + '.ready'), 'first local confirmation must be pending');
      assert.deepEqual(reservations.read().active, [afterExit]);
    }
    const receipt = issue('codex_recover', recover, A, true);
    const recovered = success(await winner.call('codex_recover', receipt));
    assert.equal(recovered.agy_recovery_state, 'explicitly_settled');
    assert.equal(recovered.agy_reservation_state, 'none');
    assert.equal(recovered.thread_id, active.threadId);
    assert.equal(recovered.turn_id, active.turnId);
    assert.equal(reservations.read().active.length, 0);
    assert.equal(reservations.owned(A, active.threadId).active, null);
    if(governed){
      const finished=new Store(taskHome).status(cwd).tasks[0];
      assert.equal(finished.status,'completed');
      assert.deepEqual(finished.governance.runtime.terminal,{threadId:active.threadId,turnId:active.turnId,status:'completed'});
      assert.equal(finished.governance.acceptance,null);
      assert.throws(()=>store.accept(cwd,1,1));
    }
    if (race) {
      fs.writeFileSync(gate + '.release', '', { flag: 'wx' });
      denied(await pending);
    }
    denied(await winner.call('codex_recover', receipt));
    const before = methods();
    for (const client of keepFirst ? [first, second] : [second]) {
      denied(await client.call('codex_recover', issue('codex_recover', recover)));
      const [settled] = success(await client.call('codex_status', issue('codex_status', args)));
      assert.equal(settled.agy_recovery_state, 'no_active_reservation');
      assert.equal(settled.agy_reservation_state, 'none');
      assert.equal(settled.turn_id, null);
      denied(await client.call('codex_interrupt', issue('codex_interrupt', recover)));
      denied(await client.call('codex_wait', issue('codex_wait', { ...recover, wait_seconds: 0 })));
      denied(await client.call('codex_status', issue('codex_status', args, B)));
    }
    // Cleanup and the losing confirmation must not send stale history/control
    // RPCs after settlement. Owner binding survives but no reservation remains.
    assert.deepEqual(methods(), before);
    assert.equal(reservations.owned(A, active.threadId).active, null);
    if (scenario === 'observed child exit') {
      // Fresh MCP and AppServer after explicit recovery, not the cached
      // loaded-thread branch. The independent fake checks exact resume and
      // turn wire fields; it deliberately withholds the terminal notification.
      policy.setModelPreference(A, { model: 'fixture-model', effort: 'medium' }, policy.read(A).revision);
      policy.setMode(A, 'hybrid', policy.read(A).revision);
      await second.close();
      const third = await launch();
      const follow = { thread_id: active.threadId, prompt: 'configured restart fixture', wait_seconds: 0 };
      const resumed = success(await third.call('codex_run', issue('codex_run', follow)));
      assert.equal(resumed.thread_id, active.threadId);
      assert.equal(resumed.status, 'inProgress');
      assert.notEqual(resumed.turn_id, active.turnId);
      const [replacement] = reservations.read().active;
      assert.equal(replacement.threadId, active.threadId);
      assert.equal(replacement.turnId, resumed.turn_id);
      assert.notEqual(replacement.id, active.id);
      assert.notEqual(replacement.processWitness.generation, active.processWitness.generation);
      assert.deepEqual(methods(), [...before, 'initialize', 'model/list', 'thread/resume', 'turn/start']);
      assert.equal(reservations.read().owners.length, 1);
    }
  } else if (afterExit.processWitness?.exited !== true) {
    denied(await second.call('codex_recover', issue('codex_recover', recover)));
    assert.deepEqual(reservations.read().active, [afterExit]);
  }
});
}
