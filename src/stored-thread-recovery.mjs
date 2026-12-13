// Read-only restart diagnostics for explicitly owned persisted threads.
// No resumption, model invocation, history output, or reservation settlement.
const fail = () => { throw Error('Codex session authorization unavailable.'); };
const terminal = new Set(['completed', 'failed', 'interrupted']);
const runtime = new Set(['notLoaded', 'idle', 'active', 'systemError']);
const validId = v => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/[\s\0]/.test(v);

export class StoredThreadRecovery {
  constructor(policy, reservations, call) {
    this.policy = policy; this.reservations = reservations; this.call = call;
  }
  async inspect({ conversationId, revision, threadId }) {
    if (!validId(threadId)) fail();
    let snapshot;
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
        else if (JSON.stringify(snapshot) !== JSON.stringify(owned)) fail();
        result = action();
        return p;
      });
      return result;
    };
    check();
    const active = snapshot.active;
    const report = evidence => {
      check();
      return { thread_id: threadId, turn_id: active?.turnId ?? null,
        status: 'unknown', agy_reservation_state: active ? (active.uncertain ? 'uncertain' : 'active') : 'none',
        agy_recovery_state: evidence };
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
    return { ...report('exact_terminal_observed'), agy_observed_terminal_status: latest.status };
  }
}
