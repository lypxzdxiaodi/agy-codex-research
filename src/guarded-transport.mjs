// Staged adapter for the MCP SDK Transport interface. Not connected by assembly yet.
// The boundary callback consumes receipts; admission must reserve ownership/workspace
// synchronously before a dispatch can reach the SDK. No admission means no dispatch.
const SAFE_REQUESTS = new Set(['initialize', 'ping', 'tools/list']);
const DENIED = 'Codex session authorization unavailable.';
const validId = id => typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));

export class GuardedTransport {
  constructor(inner, authorize, admit = () => false) {
    this.inner = inner;
    this.authorize = authorize;
    this.admit = admit;
    // JSON-RPC IDs correlate transport responses, not host conversations.
    // Never forward overlapping calls with the same typed ID to the SDK.
    this.inFlight = new Map();
  }
  get sessionId() { return this.inner.sessionId; }
  async start() {
    this.inner.onclose = () => { this.inFlight.clear(); this.onclose?.(); };
    this.inner.onerror = error => this.onerror?.(error);
    this.inner.onmessage = (message, extra) => this.receive(message, extra);
    await this.inner.start();
  }
  async send(message, options) {
    const response = message && !Object.hasOwn(message, 'method') &&
      (Object.hasOwn(message, 'result') || Object.hasOwn(message, 'error'));
    const token = response ? this.inFlight.get(message.id) : undefined;
    await this.inner.send(message, options);
    // Keep the ID occupied until the response actually leaves this transport.
    // A failed write retains it until close; a stale completion cannot clear
    // a different request that has since acquired the same ID.
    if (token && this.inFlight.get(message.id) === token) this.inFlight.delete(message.id);
  }
  close() { return this.inner.close(); }
  reject(message) {
    // Notifications cannot have a response. Do not log input, receipts or errors
    // from policy/ownership checks, including to the MCP client.
    if (!validId(message?.id)) return;
    const error = { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: DENIED } };
    Promise.resolve().then(() => this.send(error)).catch(() => this.onerror?.(Error(DENIED)));
  }
  receive(message, extra) {
    // A colliding request cannot receive its own error on the same ID: that
    // error would be indistinguishable from the original request's response.
    // Drop it before authorization/receipt consumption or SDK callbacks.
    if (validId(message?.id)) {
      if (this.inFlight.has(message.id)) return;
      this.inFlight.set(message.id, Symbol());
    }
    if (message?.jsonrpc !== '2.0') return this.reject(message);
    const { method, id } = message;
    // A bare MCP cancellation identifies a transport request, not a verified
    // Antigravity conversation. Do not abort another caller's SDK handler,
    // stop a Codex turn, release a reservation or consume any receipt.
    if (method === 'notifications/cancelled' && !Object.hasOwn(message, 'id')) return;
    if (method === 'notifications/initialized' && !Object.hasOwn(message, 'id')) {
      return this.onmessage?.(message, extra);
    }
    if (!validId(id)) return;
    if (SAFE_REQUESTS.has(method)) return this.onmessage?.(message, extra);
    if (method !== 'tools/call') return this.reject(message);
    let authorized;
    try {
      authorized = this.authorize(message);
      if (authorized.conversationId === null) {
        if (message.params?.name !== 'codex_models') throw Error(DENIED);
      } else if (typeof authorized.conversationId !== 'string' || this.admit(authorized) !== true) {
        throw Error(DENIED);
      }
    } catch { return this.reject(message); }
    // Never pass the original raw message to the SDK; its parser may discard the
    // receipt. The authorization callback supplies the already stripped request.
    return this.forward(authorized, extra);
  }
  forward(authorized, extra) {
    return this.onmessage?.(authorized.message, extra);
  }
}
