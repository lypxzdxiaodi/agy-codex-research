// Staged integration for the pinned Bridge and MCP SDK. No model-facing API.
import { AsyncLocalStorage } from 'node:async_hooks';
import { DispatchLifecycle } from './dispatch-lifecycle.mjs';
import { GuardedTransport } from './guarded-transport.mjs';
import { authorizeBridgeRequest } from './dispatch-boundary.mjs';

const starts = new Set(['codex_run', 'codex_review']);
const fail = () => { throw Error('Codex session authorization unavailable.'); };

export class BridgeStartGuard {
  constructor(bridge, policy, reservations) {
    this.bridge = bridge;
    this.policy = policy;
    this.lifecycle = new DispatchLifecycle(reservations);
    this.context = new AsyncLocalStorage();
    const app = bridge.app;
    const call = app.call.bind(app);
    app.call = (method, params, ...rest) => this.rpc(call, method, params, rest);
    const notify = app.handlers.onNotification;
    app.handlers.onNotification = (method, params) => {
      try { this.lifecycle.notification(method, params); }
      catch { this.uncertainAll(); }
      return notify(method, params);
    };
    const exit = app.handlers.onExit;
    app.handlers.onExit = () => { this.uncertainAll(); return exit(); };
    const request = app.handlers.onServerRequest;
    app.handlers.onServerRequest = (rawId, method, params) => {
      // Upstream can auto-accept when local approval is 'never'. Even a
      // read-only review must not auto-accept an unexpected approval request.
      const thread = bridge.threads.get(params?.threadId ?? params?.conversationId);
      if (thread?.approval === 'never') return app.respondError(rawId, 'Approval unavailable in guarded mode');
      return request(rawId, method, params);
    };
  }
  uncertain(id) {
    if (this.lifecycle.pending.has(id)) {
      try { this.lifecycle.uncertain(id); } catch { /* persistent exclusion remains */ }
    }
  }
  uncertainAll() {
    for (const id of this.lifecycle.pending.keys()) this.uncertain(id);
  }
  transport(inner) {
    const guard = this;
    return new (class extends GuardedTransport {
      forward(authorized, extra) {
        return guard.context.run({ authorized, used: false }, () => super.forward(authorized, extra));
      }
    })(inner, message => authorizeBridgeRequest(this.policy, message), a => starts.has(a.message.params.name));
  }
  // Wrap the original registered callback, not the raw schema. SDK validation
  // happens first, so malformed calls do not create persistent reservations.
  wrap(name, handler) {
    return async (args, ...extra) => {
      const ctx = this.context.getStore();
      if (!ctx || ctx.used || ctx.authorized.message.params.name !== name) fail();
      ctx.used = true;
      if (name === 'codex_models' && ctx.authorized.conversationId === null) return handler(args, ...extra);
      if (!starts.has(name) || !ctx.authorized.conversationId) fail();
      if (name === 'codex_run' && (args.worktree || (args.approval ?? this.bridge.defaults.approval) === 'never' ||
          (args.sandbox ?? this.bridge.defaults.sandbox) === 'danger-full-access')) fail();
      const a = ctx.authorized;
      const admitted = this.lifecycle.admitStart({ ...a, message: { ...a.message,
        params: { ...a.message.params, arguments: args } } });
      const canonical = admitted.message.params.arguments;
      const start = { id: admitted.reservationId, name, cwd: canonical.cwd,
        threadId: canonical.thread_id ?? null, resumeSent: false, turnBound: false };
      try {
        const result = await this.context.run({ ...ctx, start }, () => handler(canonical, ...extra));
        if (!start.turnBound) fail();
        return result;
      } catch {
        this.uncertain(start.id);
        return fail();
      }
    };
  }
  async rpc(call, method, params, rest) {
    const ctx = this.context.getStore(), s = ctx?.start;
    if (!s) {
      if (method === 'model/list' && ctx?.used && ctx.authorized.message.params.name === 'codex_models') return call(method, params, ...rest);
      return fail();
    }
    try {
      if (method === 'thread/start') {
        this.lifecycle.get(s.id, 'thread');
        if (s.threadId !== null || params.cwd !== s.cwd ||
            (s.name === 'codex_review' ? params.sandbox !== 'read-only' :
              params.approvalPolicy === 'never' || params.sandbox === 'danger-full-access')) fail();
        const res = await call(method, params, ...rest);
        if (res.cwd !== s.cwd) fail();
        this.lifecycle.threadResponse(s.id, res);
        s.threadId = res.thread.id;
        return res;
      }
      if (method === 'thread/resume') {
        this.lifecycle.get(s.id, 'ready');
        if (s.name !== 'codex_run' || s.resumeSent || params.threadId !== s.threadId ||
            (params.cwd !== undefined && params.cwd !== s.cwd) || params.approvalPolicy === 'never' || params.sandbox === 'danger-full-access') fail();
        s.resumeSent = true;
        const res = await call(method, { ...params, cwd: s.cwd }, ...rest);
        if (res.thread?.id !== s.threadId || (res.cwd !== undefined && res.cwd !== s.cwd)) fail();
        return res;
      }
      if (method === (s.name === 'codex_review' ? 'review/start' : 'turn/start')) {
        if (params.threadId !== s.threadId || !s.threadId ||
            (params.cwd !== undefined && params.cwd !== s.cwd) || params.approvalPolicy === 'never' ||
            (method === 'review/start' && params.delivery !== 'inline')) fail();
        this.lifecycle.beforeTurn(s.id);
        const res = await call(method, method === 'turn/start' ? { ...params, cwd: s.cwd } : params, ...rest);
        if (method === 'review/start' && res.reviewThreadId !== s.threadId) fail();
        this.lifecycle.turnResponse(s.id, res);
        s.turnBound = true;
        return res;
      }
      return fail();
    } catch {
      this.uncertain(s.id);
      return fail();
    }
  }
}
