// Internal staged lifecycle coordinator. Only trusted transport and app-server
// callbacks may call it; never expose reservation IDs or methods as MCP tools.
import {modelRerouteObservation, MAX_MODEL_REROUTES} from './task-ledger-v2.mjs';
const fail = () => { throw Error('Dispatch lifecycle unavailable'); };
const id = v => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/[\s\0]/.test(v);
const terminal = new Set(['completed', 'failed', 'interrupted']);
const MAX_EARLY = 32;

export class DispatchLifecycle {
  constructor(reservations) {
    this.reservations = reservations;
    this.pending = new Map();
  }
  // Called with the consumed receipt context, after validating upstream schema
  // and before starting a thread/turn. Worktree creation and steer need separate
  // ownership paths. Never infer a missing cwd for a new thread.
  admitStart(authorized) {
    const { conversationId, revision, message } = authorized;
    const name = message?.params?.name, args = message?.params?.arguments;
    if (!id(conversationId) || !Number.isSafeInteger(revision) || revision < 0 ||
        !args || typeof args !== 'object' || Array.isArray(args) ||
        !['codex_run', 'codex_review'].includes(name)) fail();
    if (args.worktree !== undefined && args.worktree !== false) fail();
    if (args.thread_id !== undefined && (name !== 'codex_run' || !id(args.thread_id))) fail();
    const threadId = args.thread_id ?? null;
    if (threadId === null && (typeof args.cwd !== 'string' || !args.cwd)) fail();
    if (args.cwd !== undefined && (typeof args.cwd !== 'string' || !args.cwd)) fail();
    const { agy_task: taskSelection, ...upstreamArgs } = args;
    const reservation = this.reservations.reserve({ conversationId, revision, cwd: args.cwd, threadId,
      ...(taskSelection === undefined ? {} : { taskSelection, sandbox: args.sandbox }) });
    this.pending.set(reservation.id, { reservation, phase: threadId === null ? 'thread' : 'ready', early: new Map(), earlyReroutes: [] });
    return { reservationId: reservation.id, message: { ...message, params: { ...message.params,
      arguments: { ...upstreamArgs, cwd: reservation.workspace.cwd } } } };
  }
  get(reservationId, phase) {
    const p = this.pending.get(reservationId);
    if (!p || p.phase !== phase) fail();
    return p;
  }
  // Correlate thread identity with the actual thread/start RPC response, never
  // an unsolicited notification or model-supplied new thread ID.
  threadResponse(reservationId, response) {
    const p = this.get(reservationId, 'thread'), threadId = response?.thread?.id;
    if (!id(threadId)) fail();
    p.reservation = this.reservations.bindThread(reservationId, threadId);
    p.phase = 'ready';
  }
  // Call immediately before sending turn/start or inline review/start.
  beforeTurn(reservationId) {
    const p = this.get(reservationId, 'ready');
    p.phase = 'starting';
  }
  // The response binds the exact turn; early terminal notifications are only
  // candidates until this response confirms their ID. No timing inference.
  turnResponse(reservationId, response) {
    const p = this.get(reservationId, 'starting'), turnId = response?.turn?.id;
    if (!id(turnId)) fail();
    p.reservation = this.reservations.bindTurn(reservationId, p.reservation.threadId, turnId);
    p.phase = 'running';
    const status = p.early.get(turnId);
    p.early.clear();
    const reroutes=p.earlyReroutes.filter(x=>x.turnId===turnId);
    p.earlyReroutes=[];
    for(const x of reroutes)this.reservations.recordTaskReroute(reservationId,x);
    if (status) this.finish(p, status);
  }
  finish(p, status) {
    const { id: reservationId, threadId, turnId } = p.reservation;
    this.reservations.settle(reservationId, threadId, turnId, status);
    this.pending.delete(reservationId);
  }
  // Only trusted app-server notifications enter here. Unknown/mismatched events
  // do not bind ownership or settle anything. A bounded early cache fails closed.
  notification(method, params) {
    if(method==='model/rerouted'){
      const x=modelRerouteObservation(params);
      if(!x)return false;
      const p=[...this.pending.values()].find(v=>v.reservation.threadId===x.threadId);
      if(!p?.reservation.task)return false;
      if(p.phase==='starting'){
        // A notification is only a candidate before the matching RPC response.
        if(p.early.has(x.turnId))return false;
        if(p.earlyReroutes.some(v=>v.turnId===x.turnId&&v.fromModel===x.fromModel&&v.toModel===x.toModel))return false;
        if(p.earlyReroutes.length>=MAX_MODEL_REROUTES){this.uncertain(p.reservation.id);return false;}
        p.earlyReroutes.push(x);
        return false;
      }
      if(p.phase!=='running'||p.reservation.turnId!==x.turnId)return false;
      this.reservations.recordTaskReroute(p.reservation.id,x);
      return true;
    }
    if (method !== 'turn/completed' || !id(params?.threadId) || !id(params?.turn?.id) ||
        !terminal.has(params.turn.status)) return false;
    const { threadId, turn: { id: turnId, status } } = params;
    const p = [...this.pending.values()].find(x => x.reservation.threadId === threadId);
    if (!p) return false;
    if (p.phase === 'starting') {
      if ((p.early.has(turnId) && p.early.get(turnId) !== status) ||
          (!p.early.has(turnId) && p.early.size >= MAX_EARLY)) {
        this.uncertain(p.reservation.id);
        return false;
      }
      p.early.set(turnId, status);
      return false;
    }
    if (p.phase !== 'running' || p.reservation.turnId !== turnId) return false;
    this.finish(p, status);
    return true;
  }
  // RPC errors, disconnects and ambiguous outcomes never release exclusion.
  // A later trusted reconciliation path must inspect persistent state.
  uncertain(reservationId) {
    const p = this.pending.get(reservationId);
    if (!p) fail();
    p.phase = 'uncertain'; p.early.clear(); p.earlyReroutes=[];
    this.reservations.markUncertain(reservationId);
  }
}
