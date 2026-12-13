// Internal correlation for modern App Server requests; no approval authority.
import { randomUUID } from 'node:crypto';
import { userPrompt, userResponse } from './local-user-prompt.mjs';

const approvals = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval']);
const question = 'item/tool/requestUserInput';
const valid = v => typeof v === 'string' && v.length > 0 && v.length <= 512 && !/[\s\0]/.test(v);
const fail = () => { throw Error('Codex session authorization unavailable.'); };

export class OwnedServerRequests {
  #issued = new WeakSet();
  #confirmed = new WeakMap();
  #busy = false;
  constructor(bridge, lifecycle, { presenter = null } = {}) {
    this.bridge = bridge; this.lifecycle = lifecycle; this.presenter = presenter;
  }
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
  // The pinned upstream deletes by raw request ID alone. Guarded mode
  // requires the documented threadId and exact typed requestId, and never
  // replies to a request the server has already cleared.
  resolved(params) {
    if (!valid(params?.threadId) || !(valid(params?.requestId) || Number.isSafeInteger(params?.requestId))) return false;
    const entry = [...this.bridge.requests].find(([, r]) => r.agyScope &&
      r.threadId === params.threadId && r.rawId === params.requestId);
    if (!entry) return false;
    this.bridge.requests.delete(entry[0]);
    this.bridge.changed();
    return true;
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
  ownedRecord(conversationId, requestId) {
    if (!valid(requestId)) fail();
    const record = this.bridge.requests.get(requestId), s = record?.agyScope;
    if (!s || s.conversationId !== conversationId || !this.live(record)) fail();
    const active = this.lifecycle.reservations.owned(conversationId, record.threadId).active;
    if (!active || active.uncertain || active.id !== s.reservationId || active.turnId !== s.turnId) fail();
    return record;
  }
  // Model-callable negative replies only. A receipt is not affirmative user
  // approval, and a model must never provide the user's answers.
  admit(conversationId, args) {
    if (!['decline', 'cancel'].includes(args?.decision) || args.answers !== undefined) fail();
    const record = this.ownedRecord(conversationId, args.request_id);
    if (!approvals.has(record.method)) fail();
    return { record, requestId: args.request_id, decision: args.decision, conversationId };
  }
  // An ID-only call can request a native user dialog, not choose its result.
  // The presenter is injected by the trusted launcher, never selected by MCP.
  beginPrompt(conversationId, args) {
    if (typeof this.presenter !== 'function' || this.#busy || args?.decision !== undefined || args?.answers !== undefined) fail();
    const record = this.ownedRecord(conversationId, args?.request_id);
    const descriptor = userPrompt(record, args.request_id);
    const scope = { record, requestId: args.request_id, conversationId, descriptor,
      snapshot: JSON.stringify(record.params), binding: JSON.stringify(record.agyScope),
      rawId: record.rawId, method: record.method, sent: false };
    this.#issued.add(scope);
    return scope;
  }
  currentPrompt(scope) {
    if (this.ownedRecord(scope.conversationId, scope.requestId) !== scope.record ||
        JSON.stringify(scope.record.params) !== scope.snapshot ||
        JSON.stringify(scope.record.agyScope) !== scope.binding ||
        scope.record.rawId !== scope.rawId || scope.record.method !== scope.method) fail();
  }
  async confirm(scope) {
    if (!this.#issued.delete(scope) || this.#busy) fail();
    this.currentPrompt(scope);
    this.#busy = true;
    try {
      const input = userResponse(scope.descriptor, await this.presenter(structuredClone(scope.descriptor)));
      this.currentPrompt(scope);
      this.#confirmed.set(scope, JSON.stringify(input));
      return structuredClone(input);
    } finally { this.#busy = false; }
  }
  verify(scope, requestId, input) {
    if (!scope || scope.requestId !== requestId || scope.sent) fail();
    if (this.#confirmed.has(scope)) {
      this.currentPrompt(scope);
      if (this.#confirmed.get(scope) !== JSON.stringify({ decision: input?.decision, answers: input?.answers })) fail();
      this.#confirmed.delete(scope);
    } else {
      if (scope.decision !== input?.decision) fail();
      const current = this.admit(scope.conversationId, { request_id: requestId, ...input });
      if (current.record !== scope.record) fail();
    }
    scope.sent = true;
  }
}
