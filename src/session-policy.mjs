// Conversation-scoped policy. No model prompts, credentials, or transcript content persisted.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { exactModelPreference } from './model-catalog.mjs';
import { brainHome, capture } from './gemini-history.mjs';
import { deliveryOf, plannerNote } from './delivery.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const modes = new Set(['native', 'hybrid']);
export const sessionHome = () => process.env.AGY_RESEARCH_SESSION_HOME || path.join(os.homedir(), '.agy-codex-research', 'sessions-v1');
function idOf(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('A host conversation UUID is required');
  return id.toLowerCase();
}
// An empty host cwd explicitly means no workspace; never reuse a stale one.
export function observedDirectory(cwd) {
  return typeof cwd === 'string' && path.isAbsolute(cwd) && !/[\r\n\0]/.test(cwd) ? path.normalize(cwd) : null;
}
function observedState(s, cwd) {
  const next = observedDirectory(cwd);
  const revision = s.observed && (s.cwd ?? null) !== next ? s.revision + 1 : s.revision;
  if (!Number.isSafeInteger(revision)) throw Error('Invalid conversation policy revision');
  return { ...s, observed: true, cwd: next, revision, lastSeen: new Date().toISOString() };
}
export class SessionPolicy {
  constructor(base = sessionHome(), brain = brainHome()) {
    this.base = path.resolve(base);
    this.brain = brain;
  }
  file(id) { return path.join(this.base, idOf(id) + '.json'); }
  read(id) {
    id = idOf(id);
    const f = this.file(id);
    if (!fs.existsSync(f)) return { id, mode: 'native', revision: 0, observed: false, appliedRevision: -1 };
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (s.id !== id || !modes.has(s.mode) || !Number.isSafeInteger(s.revision) || !Number.isSafeInteger(s.appliedRevision) || s.observed !== true) throw Error('Invalid conversation policy');
    if (Object.hasOwn(s, 'governanceEnabled') && typeof s.governanceEnabled !== 'boolean') throw Error('Invalid governance preference');
    if (Object.hasOwn(s, 'modelPreference')) exactModelPreference(s.modelPreference);
    return s;
  }
  // Synchronous internal lock shared by mutations and cross-store admission.
  // Never hold it over an await or a local user dialog.
  #withLock(id, fn) {
    id = idOf(id);
    fs.mkdirSync(this.base, { recursive: true, mode: 0o700 });
    const file = this.file(id), lock = file + '.lock';
    const fd = fs.openSync(lock, 'wx', 0o600);
    try { return fn(this.read(id), file); }
    finally { fs.closeSync(fd); fs.unlinkSync(lock); }
  }
  // A verified read under the same policy lock, without replacing the file.
  // Cross-store association must not perform a second policy write after
  // successfully committing its own ledger.
  withReadLock(id, fn) {
    return this.#withLock(id, s => fn(s));
  }
  mutate(id, fn) {
    return this.#withLock(id, (s, file) => {
      const next = fn(s);
      if (!next) throw Error('Policy mutation must return state');
      const tmp = file + '.' + randomUUID() + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        fs.renameSync(tmp, file);
      } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
      return next;
    });
  }
  observe(id, cwd) {
    return this.mutate(id, s => observedState(s, cwd));
  }
  setMode(id, mode, expectedRevision) {
    if (!modes.has(mode)) throw Error('Invalid collaboration mode');
    return this.mutate(id, s => {
      if (!s.observed) throw Error('Conversation has not been observed by the host hook');
      if (s.revision !== expectedRevision) throw Error('Stale configuration; reload before changing mode');
      return s.mode === mode ? s : { ...s, mode, revision: s.revision + 1, handoff:undefined,
        ...(s.delivery==='auto'?{delivery:'economy',automation:undefined}:{}) };
    });
  }
  // Staged internal opt-in. Not exposed until the runtime governance gate
  // is connected; the caller must obtain exact local user consent.
  setGovernanceEnabled(id, enabled, expectedRevision) {
    if (typeof enabled !== 'boolean' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('Invalid governance preference');
    return this.mutate(id, s => {
      if (!s.observed || (enabled && !s.cwd)) throw Error('Observed workspace required');
      if (s.revision !== expectedRevision) throw Error('Stale governance preference');
      if ((s.governanceEnabled === true) === enabled) return s;
      const revision=s.revision+1;
      if (!Number.isSafeInteger(revision)) throw Error('Invalid policy revision');
      return {...s,governanceEnabled:enabled,revision};
    });
  }
  // Internal CAS only. The caller must obtain explicit user consent and a
  // current catalog match. Sharing the policy revision invalidates old receipts.
  setModelPreference(id, value, expectedRevision) {
    const preference = exactModelPreference(value);
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw Error('Invalid policy revision');
    return this.mutate(id, s => {
      if (!s.observed) throw Error('Conversation has not been observed by the host hook');
      if (s.revision !== expectedRevision) throw Error('Stale configuration; reload before changing model');
      if (s.modelPreference?.model === preference.model && s.modelPreference?.effort === preference.effort) return s;
      const revision = s.revision + 1;
      if (!Number.isSafeInteger(revision)) throw Error('Invalid policy revision');
      return { ...s, modelPreference: preference, revision };
    });
  }
  list() {
    if (!fs.existsSync(this.base)) return [];
    return fs.readdirSync(this.base).filter(n => n.endsWith('.json') && uuid.test(n.slice(0, -5)))
      .map(n => this.read(n.slice(0, -5))).sort((a,b) => (b.lastSeen || '').localeCompare(a.lastSeen || ''));
  }
  // An intent is not an observed session. No content, workspace or tool grant
  // is imported. The same per-ID lock serializes staging, cancellation and use.
  pending(id) {
    const file=this.file(id)+'.pending';
    if(!fs.existsSync(file))return null;
    const p=JSON.parse(fs.readFileSync(file,'utf8'));
    return p.id===idOf(id)&&Number.isSafeInteger(p.expires)&&p.expires>Date.now()?p:null;
  }
  prepareHistory(id, revision, ticket, preference, snapshot, include) {
    const modelPreference=exactModelPreference(preference);
    const verify=s=>{
      if((s.observed?s.revision:null)!==revision)throw Error('Stale configuration');
      const current=capture(this.brain,id);
      if(current.identity!==snapshot.identity||current.size!==snapshot.size||current.hash!==snapshot.hash||
         (include&&!current.draft))throw Error('Stale configuration');
      return {identity:current.identity,size:current.size,hash:current.hash,expires:Date.now()+86400000};
    };
    if(revision===null){
      return this.#withLock(id,(s,file)=>{
        const pin=verify(s);
        if((this.pending(id)?.ticket??null)!==ticket)throw Error('Stale configuration');
        const tmp=file+'.'+randomUUID()+'.tmp';
        try{
          fs.writeFileSync(tmp,JSON.stringify({...pin,id,ticket:randomUUID(),modelPreference,include}),{flag:'wx',mode:0o600});
          fs.renameSync(tmp,file+'.pending');
        }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
        return 'pending';
      });
    }
    this.mutate(id,s=>{
      const pin=verify(s);
      if(!s.cwd||!Number.isSafeInteger(s.revision+1))throw Error('Stale configuration');
      return {...s,mode:'hybrid',modelPreference,revision:s.revision+1,
        handoff:include?{...pin,revision:s.revision+1}:undefined};
    });
    return 'enabled';
  }
  cancelPending(id,ticket){
    this.#withLock(id,(s,file)=>{
      if(s.observed||!ticket||this.pending(id)?.ticket!==ticket)throw Error('Stale configuration');
      fs.unlinkSync(file+'.pending');
    });
  }
  takeHistory(id,revision,cwd){
    const s=this.read(id);
    if(!s.handoff)return null;
    let note=null;
    this.mutate(id,current=>{
      const pin=current.handoff;
      if(!pin||current.revision!==revision||current.cwd!==cwd||current.mode!=='hybrid')return current;
      if(pin.revision===revision&&pin.expires>Date.now()){
        try{note=capture(this.brain,id,{pin}).draft}catch{/* stale: never substitute newer text */}
      }
      return {...current,handoff:undefined};
    });
    return note;
  }
  invocation(id, cwd, transcriptPath, restart) {
    let message = null;
    this.mutate(id, s => {
      const file=this.file(id)+'.pending';
      if(fs.existsSync(file)){
        try{
          const pin=this.pending(id);
          if(!s.observed&&pin&&observedDirectory(cwd)){
            capture(this.brain,s.id,{pin,transcriptPath});
            s={...s,mode:'hybrid',revision:1,modelPreference:exactModelPreference(pin.modelPreference),
              handoff:pin.include?{...pin,revision:1}:undefined};
          }
        }catch{/* No matching host event and log: native only. */}
        fs.unlinkSync(file);
      }
      s = observedState(s, cwd);
      const delivery=deliveryOf(s);
      if ((s.appliedRevision !== s.revision || (s.mode==='hybrid' && s.appliedDelivery!==delivery)) && (s.mode === 'hybrid' || s.revision > 0)) {
        message = s.mode === 'hybrid'
          ? 'AGY Codex Research: collaboration ENABLED for this conversation. Gemini plans and analyzes; delegate code inspection, edits, execution and engineering review through guarded Codex MCP tools directly in this conversation. Task governance is independent and optional; do not activate it implicitly. Do not silently fall back to Gemini execution. Follow user authorization and preserve experiment data.'
          : 'AGY Codex Research: collaboration DISABLED for this conversation. Supersede earlier collaboration instructions; use normal native Gemini behavior. Do not launch new Codex tasks. Existing Codex work is not automatically stopped; avoid concurrent writes until it is reconciled.';
      }
      if(message&&s.mode==='hybrid')message+=' '+plannerNote(delivery,s.automation);
      if(restart&&s.mode==='hybrid'){
        try{
          const note=restart(s);
          if(note&&s.restartNotice!==note.key){
            message=((message??'')+' '+note.text).trim();
            s={...s,restartNotice:note.key};
          }
        }catch{/* Diagnostic failure grants no new authority. */}
      }
      if(message&&s.handoff?.revision===s.revision)
        message+=' A short locally approved history excerpt is queued for the next fresh ungoverned Codex run. Send only the task and essential constraints. Do not repeat the transcript.';
      return { ...s, appliedRevision: s.revision, appliedDelivery:s.mode==='hybrid'?delivery:undefined };
    });
    return message ? { injectSteps: [{ systemMessage: { systemMessage: message } }] } : {};
  }
}
const starts = new Set(['codex_run', 'codex_review', 'codex_steer']);
export function ownTool(call) {
  if (call?.name === 'call_mcp_tool' && ['codex_bridge', 'agy-codex-research_bridge'].includes(call.args?.ServerName)) return call.args.ToolName;
  const prefix = ['mcp_codex_bridge_', 'mcp_agy-codex-research_bridge_'].find(p => typeof call?.name === 'string' && call.name.startsWith(p));
  return prefix ? call.name.slice(prefix.length) : null;
}
export function preToolUse(policy, event) {
  const tool = ownTool(event.toolCall);
  if (!starts.has(tool)) return { decision: 'allow' };
  try {
    const s = policy.read(event.conversationId);
    if (s.observed && s.mode === 'hybrid') return { decision: 'allow' };
  } catch { /* Missing or corrupt policy denies only our dispatch operations. */ }
  return { decision: 'deny', reason: 'Codex collaboration is disabled or unavailable for this conversation. Enable it explicitly in the control panel.' };
}
