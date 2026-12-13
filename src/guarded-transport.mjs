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
  }
  get sessionId() { return this.inner.sessionId; }
  async start() {
    this.inner.onclose = () => this.onclose?.();
    this.inner.onerror = error => this.onerror?.(error);
    this.inner.onmessage = (message, extra) => this.receive(message, extra);
    await this.inner.start();
  }
  send(message, options) { return this.inner.send(message, options); }
  close() { return this.inner.close(); }
  reject(message) {
    // Notifications cannot have a response. Do not log input, receipts or errors
    // from policy/ownership checks, including to the MCP client.
    if (!validId(message?.id)) return;
    const error = { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: DENIED } };
    Promise.resolve().then(() => this.inner.send(error)).catch(() => this.onerror?.(Error(DENIED)));
  }
  receive(message, extra) {
    if (message?.jsonrpc !== '2.0') return this.reject(message);
    const { method, id } = message;
    if (method === 'notifications/initialized' && !Object.hasOwn(message, 'id')) {
      return this.onmessage?.(message, extra);
    }
    if (!validId(id)) return; // including cancellation notifications until scoped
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
