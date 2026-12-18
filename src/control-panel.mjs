// Internal P3 control-plane backend. Never infer a conversation from recency.
// App-only metadata is presentation, not authorization. Every disclosure or
// mode mutation requires a trusted local presenter; callers cannot supply consent.
import { exactModelPreference, requireModelPreference } from './model-catalog.mjs';
import { InteractionError, throwIfCancelled } from './interaction-budget.mjs';
import { randomUUID } from 'node:crypto';
import { capture, discover } from './gemini-history.mjs';
const modes = new Set(['native', 'hybrid']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = () => { throw Error('Control panel request denied or unavailable.'); };
const checkAbort = throwIfCancelled;
function exactKeys(a, keys) {
  if (!a || typeof a !== 'object' || Array.isArray(a) ||
      Object.keys(a).length !== keys.length || keys.some(k => !Object.hasOwn(a, k))) fail();
}
function project(s) {
  if (!s.observed || !uuid.test(s.id) || !modes.has(s.mode) ||
      !Number.isSafeInteger(s.revision) || s.revision < 0 ||
      !(s.cwd === null || typeof s.cwd === 'string') ||
      typeof s.lastSeen !== 'string') fail();
  return { conversationId: s.id, mode: s.mode, revision: s.revision, applied:s.appliedRevision===s.revision,
    cwd: s.cwd, lastSeen: s.lastSeen, governanceEnabled: s.governanceEnabled === true,
    modelPreference: Object.hasOwn(s, 'modelPreference') ? exactModelPreference(s.modelPreference) : null };
}

export class ControlPanel {
  #pending = false;
  #history = new Map();
  constructor(policy, reservations, presenter, catalogReader = null, statusReader = null) {
    this.policy = policy;
    this.reservations = reservations;
    this.presenter = presenter;
    this.catalogReader = catalogReader;
    this.statusReader = statusReader;
  }
  async #confirmed(prompt, decision, signal, action) {
    checkAbort(signal);
    if (this.#pending) throw new InteractionError('busy');
    if (typeof this.presenter !== 'function') throw new InteractionError('launch');
    this.#pending = true;
    try {
      const response = await this.presenter(structuredClone(prompt), signal);
      checkAbort(signal);
      if (!response || Object.keys(response).length !== 1 || !Object.hasOwn(response,'decision')) throw new InteractionError('invalid_response');
      if (response.decision !== decision) throw new InteractionError(response.decision === 'cancel' ? 'cancelled' : 'denied');
      // No await between the final cancellation check and the synchronous CAS.
      return await action();
    } finally { this.#pending = false; }
  }
  async history(args,signal){
    exactKeys(args,[]);
    return this.#confirmed({
      kind:'panel-history',
      scope:'Read local titles, log headers, UUIDs, collaboration state, saved model preferences and up to 42 opening characters as fallback. Allow usage monitoring for selected chats for 30 minutes, including local token totals and Google and Codex account quota checks. Host logs may see them. Allow local preview of selected excerpts and read the Codex catalog. No inference.'
    },'view-history',signal,async()=>{
      let models=null;
      try{models=await this.catalogReader(signal)}catch{/* independent retry */}
      checkAbort(signal);
      const snapshot=new Map(), items=[];
      for(const {id,identity,size,opening,updated} of discover(this.policy.brain)){
        const state=this.policy.read(id), intent=state.observed?null:this.policy.pending(id);
        const ticket=intent?.ticket??null;
        const key=randomUUID();
        snapshot.set(key,{id,identity,size,ticket,revision:state.observed?state.revision:null,expires:Date.now()+600000});
        items.push({key,conversationId:id,opening,updated,pending:!!ticket,
          mode:state.mode,applied:state.observed&&state.appliedRevision===state.revision,governanceEnabled:state.governanceEnabled===true,
          modelPreference:intent?exactModelPreference(intent.modelPreference):state.modelPreference??null});
      }
      this.#history=snapshot;
      return {items,models};
    });
  }
  async prepare(args,signal,direct=false){
    const cancel=args?.action==='cancel';
    const include=args?.action==='handoff', preview=args?.action==='preview';
    exactKeys(args,cancel?['key','action']:['key','action','model','effort',...(direct&&include?['previewId']:[])]);
    if(!['cancel','enable','handoff','preview'].includes(args.action)||(preview&&!direct))fail();
    checkAbort(signal);
    const selected=this.#history.get(args.key);
    const conflict=()=>{throw new InteractionError('conflict')};
    if(!selected||selected.expires<=Date.now())conflict();
    const {id,revision,ticket}=selected;
    if(cancel){
      if(!ticket)conflict();
      return this.#confirmed({kind:'panel-cancel-history',conversationId:id,scope:'Cancel this pending setup only.'},
        'cancel-history',signal,()=>{
          this.policy.cancelPending(id,ticket);
          this.#history.delete(args.key);
          return {conversationId:id,status:'cancelled'};
        });
    }
    const preference=exactModelPreference({model:args.model,effort:args.effort});
    const state=this.policy.read(id);
    if((state.observed?state.revision:null)!==revision||(state.observed&&!state.cwd))conflict();
    const snapshot=capture(this.policy.brain,id);
    if(snapshot.identity!==selected.identity||snapshot.size!==selected.size)conflict();
    if((include||preview)&&!snapshot.draft)throw new InteractionError('unavailable');
    if(preview){
      const previewId=randomUUID();
      selected.preview={previewId,hash:snapshot.hash,...preference};
      return {conversationId:id,previewId,excerpts:snapshot.draft};
    }
    if(include&&direct){
      const prior=selected.preview;
      if(!prior||prior.previewId!==args.previewId||prior.hash!==snapshot.hash||
          prior.model!==preference.model||prior.effort!==preference.effort)conflict();
    }
    return this.#confirmed({
      kind:'panel-prepare',conversationId:id,workspace:state.cwd??'Only on the next matching workspace invocation within 24 hours',
      revision,model:preference.model,effort:preference.effort,
      scope:include?'Enable hybrid. Share exactly these untrusted excerpts with Codex on the next new non-governed run within 24h. Check for private data. No task starts now.':
        'Enable hybrid without sharing history. Replace any queued handoff. No task starts now.',
      ...(include?{excerpts:snapshot.draft.split('\n')}:{})
    },'prepare-history',signal,async()=>{
      const models=await this.catalogReader(signal);
      checkAbort(signal);
      if(this.#history.get(args.key)!==selected||selected.expires<=Date.now())conflict();
      const status=this.policy.prepareHistory(id,revision,ticket,requireModelPreference(preference,models),snapshot,include);
      this.#history.delete(args.key);
      return {conversationId:id,status};
    });
  }
  async list(args, signal) {
    const includeModels=args?.includeModels===true;
    exactKeys(args, includeModels ? ['includeModels'] : []);
    return this.#confirmed({
      kind: 'panel-access',
      includeModels,
      scope: (includeModels ? 'Also read available Codex models and reasoning efforts. No inference. ' : '') +
        'Observed conversation titles, UUIDs, workspace paths, modes, revisions, owned thread IDs and reservation status. Allow usage monitoring for selected chats for 30 minutes, including local token totals and Google and Codex account quota checks. This client may expose them to its model or logs.'
    }, 'view', signal, async () => {
      // Catalog failure must not lock the user out of native mode or recovery.
      let models=null;
      if(includeModels){
        try { models=await this.catalogReader(signal); }
        catch { models=null; }
        checkAbort(signal);
      }
      const sessions = this.policy.list().map(project).sort((a,b) => a.conversationId.localeCompare(b.conversationId));
      // Bounded first increment; add explicit pagination before supporting larger stores.
      if (sessions.length > 200) fail();
      const state = this.reservations.read();
      if (state.owners.length > 1000) fail();
      return { conversations: sessions.map(s => {
        const active = state.active.find(r => r.conversationId === s.conversationId);
        return { ...s,
          ownedThreadIds: state.owners.filter(o => o.conversationId === s.conversationId).map(o => o.threadId).sort(),
          reservation: active ? { state: active.uncertain ? 'uncertain' : 'reserved', threadId: active.threadId } : null };
      }), selection: null, ...(includeModels?{models}:{}) };
    });
  }
  async models(args, signal) {
    exactKeys(args, []);
    if (typeof this.catalogReader !== 'function') fail();
    return this.#confirmed({
      kind: 'panel-models',
      scope: 'Read the configured Codex account model catalog and reasoning effort choices. No task is started. The host or model may see the returned options.'
    }, 'view-models', signal, async () => {
      const models = await this.catalogReader(signal);
      checkAbort(signal);
      return { models };
    });
  }
  // The production bridge requires the exact persisted pair. App visibility
  // is not authorization: the exact local confirmation and CAS are mandatory.
  async setModelPreference(args, signal) {
    exactKeys(args, ['conversationId', 'revision', 'model', 'effort']);
    const { conversationId, revision } = args;
    if (typeof conversationId !== 'string' || !uuid.test(conversationId) ||
        !Number.isSafeInteger(revision) || revision < 0 ||
        typeof this.catalogReader !== 'function') fail();
    const preference = exactModelPreference({ model: args.model, effort: args.effort });
    const before = project(this.policy.read(conversationId));
    if (before.revision !== revision) throw new InteractionError('conflict');
    return this.#confirmed({
      kind: 'panel-model-preference', conversationId: before.conversationId,
      cwd: before.cwd, revision, requestedModel: preference.model, requestedEffort: preference.effort,
      scope: 'Save this exact Codex model and effort for future work in this conversation only. No existing task is changed or started.'
    }, 'change-model-preference', signal, async () => {
      const catalog = await this.catalogReader(signal);
      checkAbort(signal);
      const verified = requireModelPreference(preference, catalog);
      const state = this.policy.setModelPreference(before.conversationId, verified, revision);
      return project(state);
    });
  }
  async threadStatus(args, signal) {
    exactKeys(args, ['conversationId', 'revision', 'threadId']);
    const { conversationId, revision, threadId } = args;
    if (typeof conversationId !== 'string' || !uuid.test(conversationId) ||
        !Number.isSafeInteger(revision) || revision < 0 ||
        typeof threadId !== 'string' || !threadId.length || threadId.length > 512 || /[\s\0]/.test(threadId) ||
        typeof this.statusReader !== 'function') fail();
    const before = project(this.policy.read(conversationId));
    if (before.revision !== revision) throw new InteractionError('conflict');
    const owner = this.reservations.owned(before.conversationId, threadId);
    return this.#confirmed({
      kind: 'panel-thread-status', conversationId: before.conversationId,
      cwd: owner.workspace.cwd, revision, threadId,
      scope: 'Read advisory stored status of this exact owned thread. No resumption, execution, interruption or reservation release. This client may expose the result to the model or logs.'
    }, 'view-thread-status', signal, async () => {
      const report = await this.statusReader({ conversationId: before.conversationId, revision, threadId }, signal);
      checkAbort(signal);
      // Never surface raw history, prompts or arbitrary RPC fields.
      if (!report || report.thread_id !== threadId || report.status !== 'unknown' ||
          !['none','active','uncertain'].includes(report.agy_reservation_state) ||
          !['no_active_reservation','unbound_turn','runtime_not_idle','exact_turn_not_observed','terminal_not_observed','exact_terminal_observed'].includes(report.agy_recovery_state) ||
          !(report.turn_id === null || (typeof report.turn_id === 'string' && report.turn_id.length > 0 && report.turn_id.length <= 512 && !/[\s\0]/.test(report.turn_id)))) fail();
      const terminal = report.agy_observed_terminal_status ?? null;
      if (report.agy_recovery_state === 'exact_terminal_observed' ? !['completed','failed','interrupted'].includes(terminal) : terminal !== null) fail();
      return { conversationId: before.conversationId, revision, threadId, turnId: report.turn_id,
        reservationState: report.agy_reservation_state, observation: report.agy_recovery_state,
        observedTerminalStatus: terminal, liveStatus: 'unknown' };
    });
  }
  async setMode(args, signal) {
    exactKeys(args, ['conversationId', 'mode', 'revision']);
    const { conversationId, mode, revision } = args;
    if (typeof conversationId !== 'string' || !uuid.test(conversationId) ||
        !modes.has(mode) || !Number.isSafeInteger(revision) || revision < 0) fail();
    const before = project(this.policy.read(conversationId));
    if (before.revision !== revision) throw new InteractionError('conflict');
    return this.#confirmed({
      kind: 'panel-mode', conversationId: before.conversationId, cwd: before.cwd,
      revision, previousMode: before.mode, requestedMode: mode,
      scope: 'Change collaboration mode for this exact observed conversation only. Disabling does not stop existing work.'
    }, 'change-mode', signal, () => {
      // setMode checks observation and expected revision under its policy lock.
      // No reservation, thread, or task-governance state is changed here.
      return project(this.policy.setMode(before.conversationId, mode, revision));
    });
  }
}
