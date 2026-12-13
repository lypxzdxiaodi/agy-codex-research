// Internal correlation for modern App Server requests; no approval authority.
import { randomUUID } from 'node:crypto';

const approvals = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval']);
const question = 'item/tool/requestUserInput';
const valid = v => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/[\s\0]/.test(v);
const fail = () => { throw Error('Codex session authorization unavailable.'); };

export class OwnedServerRequests {
  constructor(bridge, lifecycle) { this.bridge = bridge; this.lifecycle = lifecycle; }
  live(record, early = false) {
    const s = record?.agyScope, p = this.lifecycle.pending.get(s?.reservationId);
    if (!p || p.reservation.threadId !== record.threadId || p.reservation.conversationId !== s.conversationId) return false;
    return p.phase === 'running' ? p.reservation.turnId === s.turnId : early && p.phase === 'starting';
  }
  receive(rawId, method, params, forward) {
    const b = this.bridge, reject = () => b.app.respondError(rawId, 'Request unavailable in guarded mode');
    if ((!approvals.has(method) && method !== question) || !valid(params?.threadId) || !valid(params?.turnId) ||
        !valid(params?.itemId) || !(valid(rawId) || Number.isSafeInteger(rawId)) || b.threads.get(params.threadId)?.approval === 'never') return reject();
    const p = [...this.lifecycle.pending.values()].find(p => p.reservation.threadId === params.threadId);
    if (!p || !valid(p.reservation.conversationId) || !['starting', 'running'].includes(p.phase) ||
        (p.phase === 'running' && p.reservation.turnId !== params.turnId)) return reject();
    const records = [...b.requests.values()];
    if (records.some(r => r.rawId === rawId) || records.filter(r => r.agyScope?.reservationId === p.reservation.id).length >= 32) return reject();
    forward(rawId, method, params);
    const entry = [...b.requests].find(([, r]) => r.rawId === rawId && r.params === params && r.method === method);
    if (!entry) return fail();
    const [old, record] = entry;
    record.agyScope = { reservationId: p.reservation.id, conversationId: p.reservation.conversationId, turnId: params.turnId };
    // Upstream's req_1 counter resets on restart; do not let old model-facing
    // request IDs alias a later request. Keep raw RPC IDs internal.
    b.requests.delete(old); b.requests.set(randomUUID(), record); b.changed();
  }
  visible(entries) { return entries.filter(e => this.live(this.bridge.requests.get(e.request_id))); }
  prune(reservationId) {
    for (const [key, r] of this.bridge.requests) {
      if (r.agyScope?.reservationId === reservationId && !this.live(r)) {
        this.bridge.requests.delete(key);
        this.bridge.app.respondError(r.rawId, 'Request unavailable in guarded mode');
      }
    }
  }
  // Negative approvals only. A dispatch receipt proves neither affirmative
  // user approval nor user authorship of answers. Never grant permissions.
  admit(conversationId, args) {
    if (!valid(args?.request_id) || !['decline', 'cancel'].includes(args.decision) || args.answers !== undefined) fail();
    const record = this.bridge.requests.get(args.request_id), s = record?.agyScope;
    if (!s || s.conversationId !== conversationId || !approvals.has(record.method) || !this.live(record)) fail();
    const active = this.lifecycle.reservations.owned(conversationId, record.threadId).active;
    if (!active || active.uncertain || active.id !== s.reservationId || active.turnId !== s.turnId) fail();
    return { record, requestId: args.request_id, decision: args.decision, conversationId };
  }
  verify(scope, requestId, input) {
    if (!scope || scope.requestId !== requestId || scope.decision !== input?.decision || scope.sent) fail();
    const current = this.admit(scope.conversationId, { request_id: requestId, ...input });
    if (current.record !== scope.record) fail();
    scope.sent = true;
  }
}
