// Restart diagnostics and an internal, staged recovery coordinator.
// No resumption, model invocation, or history output. Settlement requires local confirmation.
// Only trusted local code may inject a confirmation presenter.
import { isDeepStrictEqual } from 'node:util';
import { recoveryRoute } from './restart-state.mjs';
const fail = () => { throw Error('Codex session authorization unavailable.'); };
const terminal = new Set(['completed', 'failed', 'interrupted']);
const runtime = new Set(['notLoaded', 'idle', 'active', 'systemError']);
const validId = v => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/[\s\0]/.test(v);

export class StoredThreadRecovery {
  constructor(policy, reservations, call, { confirmRecovery = null } = {}) {
    this.policy = policy; this.reservations = reservations; this.call = call;
    this.confirmRecovery = confirmRecovery;
    this.settling = false;
  }
  async inspect(args) {
    return (await this.#inspect(args)).report;
  }
  // Guarded callers can request settlement; only the local presenter decides.
  async settle({ conversationId, revision, threadId }) {
    if (typeof this.confirmRecovery !== 'function' || this.settling) fail();
    const args = { conversationId, revision, threadId };
    this.settling = true;
    try {
      const first = await this.#inspect(args);
      const { report, snapshot } = first;
      const active = snapshot.active;
      if (!active?.uncertain || active.processWitness?.exited !== true ||
          report.agy_recovery_state !== 'exact_terminal_observed') fail();
      const status = report.agy_observed_terminal_status;
      // The trusted presenter must show this exact scope and explicitly require
      // confirmation that no descendants or other external writers remain.
      // A completed turn and child exit alone cannot prove that condition.
      const approved = await this.confirmRecovery(structuredClone({
        conversationId: snapshot.conversationId, reservationId: active.id,
        threadId: active.threadId, turnId: active.turnId, workspace: snapshot.workspace,
        generation: active.processWitness.generation, status,
        requiresExternalWritersStopped: true
      }));
      if (approved !== true) fail();
      // Freshly query the exact same snapshot after the user decision. A mode
      // cycle, new/latest turn, changed terminal status or reservation denies.
      const fresh = await this.#inspect(args, snapshot);
      if (fresh.report.agy_recovery_state !== 'exact_terminal_observed' ||
          fresh.report.agy_observed_terminal_status !== status) fail();
      this.reservations.settleRecovered({
        conversationId: args.conversationId, revision: args.revision, snapshot, status
      });
      return { thread_id: active.threadId, turn_id: active.turnId,
        agy_reservation_state: 'none', agy_recovery_state: 'explicitly_settled',
        agy_observed_terminal_status: status };
    } finally { this.settling = false; }
  }
  async #inspect({ conversationId, revision, threadId }, expected) {
    if (!validId(threadId)) fail();
    let snapshot = expected;
    // Revalidate exact ownership, captured revision and unchanged reservation
    // at each RPC boundary and after awaiting. Both modes permit diagnostics.
    const check = (action = () => undefined) => {
      let result;
      this.policy.mutate(conversationId, p => {
        if (!p.observed || p.revision !== revision) fail();
        const owned = this.reservations.owned(conversationId, threadId);
        if (owned.threadId !== threadId || owned.conversationId !== p.id ||
            (owned.active && (owned.active.threadId !== threadId || owned.active.conversationId !== p.id))) fail();
        if (!snapshot) snapshot = structuredClone(owned);
        else if (!isDeepStrictEqual(snapshot, owned)) fail();
        result = action();
        return p;
      });
      return result;
    };
    check();
    const active = snapshot.active;
    const report = evidence => {
      check();
      return { snapshot, report: { thread_id: threadId, turn_id: active?.turnId ?? null,
        status: 'unknown', agy_reservation_state: active ? (active.uncertain ? 'uncertain' : 'active') : 'none',
        agy_recovery_state: evidence } };
    };
    if (!active) return report('no_active_reservation');
    if (!validId(active.turnId)) return report('unbound_turn');
    // Documented read-only RPCs, never thread/resume or a model call.
    // Query one latest turn without item data; no unbounded history fallback.
    const result = await check(() => this.call('thread/read', { threadId, includeTurns: false }));
    const thread = result?.thread;
    if (thread?.id !== threadId || thread.cwd !== snapshot.workspace.cwd ||
        !runtime.has(thread.status?.type)) fail();
    if (!['idle', 'notLoaded'].includes(thread.status.type)) return report('runtime_not_idle');
    const turns = await check(() => this.call('thread/turns/list',
      { threadId, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' }));
    if (!Array.isArray(turns?.data) || turns.data.length > 1) fail();
    const latest = turns.data[0];
    if (latest?.id !== active.turnId) return report('exact_turn_not_observed');
    if (!terminal.has(latest.status)) return report('terminal_not_observed');
    // Persisted terminal evidence is advisory here, not permission to release.
    // Keep exclusion until a separate, explicitly scoped reconciliation step.
    const observed = report('exact_terminal_observed');
    observed.report.agy_observed_terminal_status = latest.status;
    observed.report.agy_next_action = ({
      live:'Original process may still be active. Do not retry, recover or poll. Check the workspace panel.',
      legacy:'Legacy reservation without process records. Request offline verification. Do not retry or poll.'
    })[recoveryRoute(active)] ?? 'Open the workspace panel to verify writers and settle. Do not retry, wait or poll.';
    return observed;
  }
}
