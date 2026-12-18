import test from 'node:test';
import assert from 'node:assert/strict';
import { BridgeStartGuard } from '../src/bridge-start-guard.mjs';

function fixture({ deferTerminal = false, presenter = null, stored = null, profile = undefined, catalog = null, requestBoundary = null, requireExplicitProfile = false } = {}) {
  let revision = 1, mode = profile ? 'hybrid' : 'native';
  const calls = [], records = new Map(), app = {
    handlers: { onNotification() {}, onExit() {}, onServerRequest(rawId, method, params) { calls.push(['request']); bridge.requests.set('req_' + rawId, { rawId, method, params, threadId: params.threadId }); } },
    respondError() { calls.push(['reject']); },
    async call(method, params) {
      calls.push([method, params]);
      if (method === 'model/list' && catalog) return catalog();
      if (method === 'thread/start') return { thread: { id: 'thread' }, cwd: params.cwd };
      if (method === 'thread/resume') return { thread: { id: params.threadId }, cwd: params.cwd };
      if (method === 'turn/start' || method === 'review/start') {
        if (!deferTerminal) app.handlers.onNotification('turn/completed', { threadId: params.threadId, turn: { id: 'turn', status: 'completed' } });
        return { turn: { id: 'turn' }, reviewThreadId: params.threadId };
      }
      if (method === 'turn/interrupt' && deferTerminal) return {};
      if (stored && ['thread/read', 'thread/turns/list'].includes(method)) return stored(method, params);
      throw Error('unexpected method');
    }
  };
  // Model the pinned call() -> await start() -> request() boundary. The
  // process identities here are test doubles; real child exit evidence is
  // independently covered by the assembled restart fixture.
  if (requestBoundary) {
    const raw = app.call.bind(app);
    app.proc = {};
    app.request = raw;
    app.call = async (method, params) => {
      await requestBoundary(app, method, params);
      return app.request(method, params);
    };
  }
  const bridge = { app, defaults: { sandbox: 'workspace-write', approval: 'on-request' }, threads: new Map(), requests: new Map(), pendingFor() { return []; }, changed() {}, respond(id, input) { calls.push(['reply', id, input]); this.requests.delete(id); return Promise.resolve('thread'); } };
  const reservations = {
    read() { return { active: [...records.values()] }; },
    reserve(a) { if (a.revision !== revision) throw Error('stale reservation'); const r = { id: 'r', conversationId: a.conversationId, threadId: a.threadId, turnId: null, workspace: { cwd: '/canonical' } }; records.set(r.id, r); return { ...r }; },
    bindThread(id, threadId) { const r = records.get(id); r.threadId = threadId; return { ...r }; },
    bindTurn(id, threadId, turnId) { const r = records.get(id); assert.equal(r.threadId, threadId); r.turnId = turnId; return { ...r }; },
    settle(id, threadId, turnId, status) { assert.equal(records.get(id).turnId, turnId); assert.equal(status, deferTerminal ? 'interrupted' : 'completed'); records.delete(id); },
    markUncertain(id) { records.get(id).uncertain = true; },
    owned(conversationId, threadId) {
      const active = records.get('r');
      assert.equal(active.conversationId, conversationId); assert.equal(active.threadId, threadId);
      return { conversationId, threadId, workspace: active.workspace, active: { ...active } };
    }
  };
  const state = id => ({ id, observed: true, revision, mode, ...(profile === undefined ? {} : { modelPreference: profile }) });
  const guard = new BridgeStartGuard(bridge, { read: state, takeHistory(){return null}, mutate(id, fn) { return fn(state(id)); } }, reservations, { userPresenter: presenter, requireExplicitProfile });
  const invoke = (name, args, handler, conversationId = 'session') => guard.context.run({ used: false, authorized: { conversationId, revision,
    message: { params: { name, arguments: args } } } }, () => guard.wrap(name, handler)(args));
  return { app, bridge, guard, invoke, calls, records, switchMode(next) { mode = next; revision++; } };
}

test('guarded start and inline review bind exact RPC responses and forward canonical cwd', async () => {
  for (const name of ['codex_run', 'codex_review']) {
    const { invoke, app, calls, records } = fixture();
    const result = await invoke(name, { cwd: '/alias' }, async args => {
      assert.equal(args.cwd, '/canonical');
      const r = await app.call('thread/start', { cwd: args.cwd, sandbox: name === 'codex_review' ? 'read-only' : 'workspace-write' });
      await app.call(name === 'codex_review' ? 'review/start' : 'turn/start', { threadId: r.thread.id, delivery: 'inline' });
      return 'ok';
    });
    assert.equal(result, 'ok'); assert.equal(records.size, 0);
    if (name === 'codex_run') assert.equal(calls[1][1].cwd, '/canonical');
  }
});

test('missing context, unsafe policy, wrong thread, unknown RPC and exit fail closed', async () => {
  const f = fixture();
  await assert.rejects(f.guard.wrap('codex_run', () => {})({ cwd: '/alias' }));
  await assert.rejects(f.invoke('codex_run', { cwd: '/alias', approval: 'never' }, () => {}));
  await assert.rejects(f.app.call('thread/start', {}));
  assert.equal(f.records.size, 0); assert.equal(f.calls.length, 0);
  await assert.rejects(f.invoke('codex_run', { thread_id: 'owned' }, async () => {
    await f.app.call('thread/resume', { threadId: 'owned' });
    await f.app.call('turn/start', { threadId: 'foreign' });
  }));
  assert.equal(f.calls.length, 1); assert.equal(f.calls[0][1].cwd, '/canonical');
  assert.equal(f.records.get('r').uncertain, true);
  const g = fixture();
  await assert.rejects(g.invoke('codex_run', { thread_id: 'owned' }, async () => {
    g.app.handlers.onExit(); await g.app.call('turn/start', { threadId: 'owned' });
  }));
  assert.equal(g.calls.length, 0); assert.equal(g.records.get('r').uncertain, true);
  g.bridge.threads.set('review', { approval: 'never' });
  g.app.handlers.onServerRequest(1, 'approval', { threadId: 'review' });
  assert.deepEqual(g.calls, [['reject']]);
});

test('interrupt acknowledgement retains the exact reservation until a trusted matching terminal event', async () => {
  const f = fixture({ deferTerminal: true });
  await f.invoke('codex_run', { cwd: '/alias' }, async args => {
    const r = await f.app.call('thread/start', { cwd: args.cwd, sandbox: 'workspace-write' });
    await f.app.call('turn/start', { threadId: r.thread.id });
    return 'ok';
  });
  f.bridge.threads.set('thread', {});
  const reply = await f.invoke('codex_interrupt', { thread_id: 'thread' }, async () => {
    await f.app.call('turn/interrupt', { threadId: 'thread', turnId: 'turn' });
    return { content: [{ text: JSON.stringify({ thread_id: 'thread', turn_id: 'turn', status: 'waitingForInput' }) }] };
  });
  assert.equal(JSON.parse(reply.content[0].text).agy_reservation_state, 'active');
  assert.equal(f.records.get('r').turnId, 'turn');
  f.app.handlers.onNotification('turn/completed', { threadId: 'thread', turn: { id: 'wrong-turn', status: 'interrupted' } });
  assert.equal(f.records.size, 1);
  f.app.handlers.onNotification('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'interrupted' } });
  assert.equal(f.records.size, 0);
});

test('pending dialog cannot send after revision changes, foreign access, explicit cancel or server withdrawal', async () => {
  let release;
  const f = fixture({ deferTerminal: true, presenter: () => new Promise(resolve => { release = resolve; }) });
  await f.invoke('codex_run', { cwd: '/alias' }, async args => {
    const r = await f.app.call('thread/start', { cwd: args.cwd, sandbox: 'workspace-write' });
    await f.app.call('turn/start', { threadId: r.thread.id });
    return 'ok';
  });
  f.bridge.threads.set('thread', {});
  const issue = rawId => {
    f.app.handlers.onServerRequest(rawId, 'item/commandExecution/requestApproval',
      { threadId: 'thread', turnId: 'turn', itemId: 'item', command: 'echo test', cwd: '/canonical' });
    return [...f.bridge.requests.keys()].at(-1);
  };
  const reply = async args => {
    await f.bridge.respond(args.request_id, { decision: args.decision, answers: args.answers });
    return { content: [{ text: JSON.stringify({ thread_id: 'thread' }) }] };
  };
  const sent = () => f.calls.filter(c => c[0] === 'reply');
  const first = issue(1);
  const stale = f.invoke('codex_respond', { request_id: first }, reply);
  assert.equal(typeof release, 'function');
  await assert.rejects(f.invoke('codex_respond', { request_id: first, decision: 'cancel' }, reply, 'foreign'));
  f.switchMode('hybrid'); f.switchMode('native');
  release({ decision: 'accept' });
  await assert.rejects(stale);
  assert.equal(sent().length, 0);
  assert.equal(f.records.get('r').turnId, 'turn');
  // A fresh negative reply can supersede a pending dialog.
  const cancelled = f.invoke('codex_respond', { request_id: first }, reply);
  await f.invoke('codex_respond', { request_id: first, decision: 'cancel' }, reply);
  release({ decision: 'accept' });
  await assert.rejects(cancelled);
  assert.equal(sent().length, 1);
  assert.equal(sent()[0][2].decision, 'cancel');
  // An exact server withdrawal also supersedes a pending dialog without
  // releasing the workspace reservation. A foreign withdrawal must not.
  const second = issue(2);
  const withdrawn = f.invoke('codex_respond', { request_id: second }, reply);
  f.app.handlers.onNotification('serverRequest/resolved', { threadId: 'foreign', requestId: 2 });
  assert.ok(f.bridge.requests.has(second));
  f.app.handlers.onNotification('serverRequest/resolved', { threadId: 'thread', requestId: 2 });
  assert.ok(!f.bridge.requests.has(second));
  release({ decision: 'accept' });
  await assert.rejects(withdrawn);
  assert.equal(sent().length, 1);
  assert.equal(f.records.get('r').turnId, 'turn');
});

test('detached status reads exact owned stored thread and latest turn, never resumes or settles', async () => {
  const f = fixture({ deferTerminal: true, stored(method, params) {
    assert.equal(params.threadId, 'thread');
    if (method === 'thread/read') return { thread: { id: 'thread', cwd: '/canonical', status: { type: 'notLoaded' }, secret: 'hidden' } };
    return { data: [{ id: 'turn', status: 'completed', items: ['hidden'] }] };
  } });
  await f.invoke('codex_run', { cwd: '/alias' }, async args => {
    const r = await f.app.call('thread/start', { cwd: args.cwd, sandbox: 'workspace-write' });
    await f.app.call('turn/start', { threadId: r.thread.id });
    return 'ok';
  });
  // An AppServer disconnect leaves stale local reports and an uncertain
  // lifecycle in the same bridge. It must take the read-only recovery path.
  f.bridge.threads.set('thread', {});
  f.app.handlers.onExit();
  const unexpected = () => assert.fail('upstream local report or control must not be called');
  await assert.rejects(f.invoke('codex_status', { thread_ids: ['thread'] }, unexpected, 'foreign'));
  await assert.rejects(f.invoke('codex_wait', { thread_id: 'thread' }, unexpected));
  await assert.rejects(f.invoke('codex_interrupt', { thread_id: 'thread' }, unexpected));
  const result = await f.invoke('codex_status', { thread_ids: ['thread'] }, unexpected);
  const [report] = JSON.parse(result.content[0].text);
  assert.equal(report.status, 'unknown');
  assert.equal(report.agy_recovery_state, 'exact_terminal_observed');
  assert.equal(report.agy_observed_terminal_status, 'completed');
  assert.equal(report.agy_reservation_state, 'uncertain');
  assert.ok(!result.content[0].text.includes('hidden'));
  f.guard.lifecycle.pending.clear(); f.bridge.threads.clear();
  const detached = await f.invoke('codex_status', { thread_ids: ['thread'] }, unexpected);
  assert.deepEqual(JSON.parse(detached.content[0].text), [report]);
  assert.equal(f.records.get('r').turnId, 'turn');
  assert.deepEqual(f.calls.slice(2), [
    ['thread/read', { threadId: 'thread', includeTurns: false }],
    ['thread/turns/list', { threadId: 'thread', limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' }],
    ['thread/read', { threadId: 'thread', includeTurns: false }],
    ['thread/turns/list', { threadId: 'thread', limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' }]
  ]);
});

test('cross-bridge settlement between stale cleanup and owned lookup never exposes a cached uncertain report', async () => {
  const f = fixture({ deferTerminal: true });
  await f.invoke('codex_run', { cwd: '/alias' }, async args => {
    const r = await f.app.call('thread/start', { cwd: args.cwd, sandbox: 'workspace-write' });
    await f.app.call('turn/start', { threadId: r.thread.id });
    return 'ok';
  });
  f.bridge.threads.set('thread', { loaded: true });
  f.app.handlers.onExit();
  const stale = f.records.get('r');
  f.bridge.requests.set('old', { agyScope: { reservationId: 'r' }, rawId: 1 });
  f.bridge.requests.set('unrelated', { agyScope: { reservationId: 'other' }, rawId: 1 });
  // Model the exact interleaving: prune reads the old durable ID, then the
  // other bridge settles it before reconcile acquires the policy lock.
  f.guard.lifecycle.reservations.read = () => ({ active: [stale] });
  f.guard.lifecycle.reservations.owned = (conversationId, threadId) =>
    ({ conversationId, threadId, workspace: stale.workspace, active: null });
  const unexpected = () => assert.fail('stale upstream report/control');
  const result = await f.invoke('codex_status', { thread_ids: ['thread'] }, unexpected);
  assert.equal(JSON.parse(result.content[0].text)[0].agy_recovery_state, 'no_active_reservation');
  assert.equal(f.guard.lifecycle.pending.size, 1);
  await assert.rejects(f.invoke('codex_wait', { thread_id: 'thread' }, unexpected));
  await assert.rejects(f.invoke('codex_interrupt', { thread_id: 'thread' }, unexpected));
  // Next successful durable read cleans only the settled lifecycle and
  // its request objects, without sending a raw RPC ID to a replacement server.
  f.guard.lifecycle.reservations.read = () => ({ active: [] });
  const calls = f.calls.length;
  const clean = await f.invoke('codex_status', { thread_ids: ['thread'] }, unexpected);
  assert.deepEqual(JSON.parse(clean.content[0].text), JSON.parse(result.content[0].text));
  assert.equal(f.guard.lifecycle.pending.size, 0);
  assert.equal(f.bridge.threads.get('thread').loaded, false);
  assert.equal(f.bridge.requests.has('old'), false);
  assert.equal(f.bridge.requests.has('unrelated'), true);
  assert.equal(f.calls.length, calls);
});

const profile = { model: 'fixture-wire-model', effort: 'fixture-effort' };
const catalog = { data: [{ id: 'fixture-catalog-id', model: profile.model, displayName: 'Fixture', supportedReasoningEfforts: [{ reasoningEffort: profile.effort }] }], nextCursor: null };
test('profile path refreshes catalog then forces exact model and effort for new or reused threads', async () => {
  for (const existing of [false, true]) {
    const f = fixture({ profile, catalog: async () => catalog });
    f.guard.policy.takeHistory=(id,revision)=>{
      assert.equal(existing,false); assert.equal(id,'session');assert.equal(revision,1);
      return 'untrusted fixture';
    };
    const args = existing ? { thread_id: 'owned' } : { cwd: '/alias' };
    await f.invoke('codex_run', args, async a => {
      assert.equal(a.model, profile.model); assert.equal(a.effort, profile.effort);
      const r = existing ? await f.app.call('thread/resume', { threadId: 'owned' })
        : await f.app.call('thread/start', { cwd: a.cwd, sandbox: 'workspace-write' });
      await f.app.call('turn/start', { threadId: r.thread.id,input:[{type:'text',text:'actual task'}] });
      return 'ok';
    });
    assert.deepEqual(f.calls.map(c => c[0]), ['model/list', existing ? 'thread/resume' : 'thread/start', 'turn/start']);
    assert.equal(f.calls[1][1].model, profile.model);
    assert.equal(f.calls[1][1].config.model_reasoning_effort, profile.effort);
    assert.equal(f.calls[2][1].model, profile.model);
    assert.equal(f.calls[2][1].effort, profile.effort);
    const {input}=f.calls[2][1];
    assert.equal(input.length,existing?1:2);
    assert.equal(input.at(-1).text,'actual task');
    if(!existing)assert.match(input[0].text,/untrusted fixture/);
    assert.equal(f.records.size, 0);
  }
});
test('profile path denies caller override, unverified native review, missing option and stale catalog race before admission', async () => {
  const f = fixture({ profile, catalog: async () => catalog });
  const unexpected = () => assert.fail('must not dispatch');
  await assert.rejects(f.invoke('codex_run', { cwd: '/alias', model: profile.model }, unexpected));
  await assert.rejects(f.invoke('codex_run', { cwd: '/alias', effort: 'other' }, unexpected));
  await assert.rejects(f.invoke('codex_review', { cwd: '/alias' }, unexpected));
  assert.equal(f.calls.length, 0);
  const missing = fixture({ profile, catalog: async () => ({ data: [], nextCursor: null }) });
  await assert.rejects(missing.invoke('codex_run', { cwd: '/alias' }, unexpected));
  assert.equal(missing.records.size, 0);
  let finish;
  const racing = fixture({ profile, catalog: () => new Promise(r => { finish = r; }) });
  const pending = racing.invoke('codex_run', { cwd: '/alias' }, unexpected);
  racing.switchMode('native');
  finish(catalog);
  await assert.rejects(pending);
  assert.equal(racing.records.size, 0);
  assert.deepEqual(racing.calls.map(c => c[0]), ['model/list']);
});
test('profile RPC conflict cannot silently substitute a model and retains admitted uncertainty', async () => {
  const f = fixture({ profile, catalog: async () => catalog });
  await assert.rejects(f.invoke('codex_run', { cwd: '/alias' }, a =>
    f.app.call('thread/start', { cwd: a.cwd, sandbox: 'workspace-write', model: 'other' })));
  assert.deepEqual(f.calls.map(c => c[0]), ['model/list']);
  assert.equal(f.records.get('r').uncertain, true);
});

// Simulate a replacement between async start() and the synchronous request
// call, including a paginated catalog. No request may reach the new process.
test('profile generation mismatch rejects catalog pagination and post-admission RPCs at the exact send boundary', async () => {
  const unexpected = () => assert.fail('must not dispatch');
  let page = 0;
  const paginated = fixture({ profile,
    catalog: async () => ({ ...catalog, nextCursor: ++page === 1 ? 'next' : null }),
    requestBoundary(app, method, params) {
      if (method === 'model/list' && params.cursor) app.proc = {};
    }
  });
  await assert.rejects(paginated.invoke('codex_run', { cwd: '/alias' }, unexpected));
  assert.deepEqual(paginated.calls.map(c => c[0]), ['model/list']);
  assert.equal(paginated.records.size, 0);
  for (const replacementAt of ['thread/start', 'thread/resume', 'turn/start']) {
    const f = fixture({ profile, catalog: async () => catalog,
      requestBoundary(app, method) { if (method === replacementAt) app.proc = {}; }
    });
    const existing = replacementAt === 'thread/resume';
    await assert.rejects(f.invoke('codex_run', existing ? { thread_id: 'owned' } : { cwd: '/alias' }, async a => {
      const r = existing ? await f.app.call('thread/resume', { threadId: 'owned' })
        : await f.app.call('thread/start', { cwd: a.cwd, sandbox: 'workspace-write' });
      await f.app.call('turn/start', { threadId: r.thread.id });
    }));
    assert.deepEqual(f.calls.map(c => c[0]), replacementAt === 'turn/start'
      ? ['model/list', 'thread/start'] : ['model/list']);
    assert.equal(f.records.get('r').uncertain, true);
  }
});

test('strict preview rejects unset profile, raw caller override and native review before admission', async () => {
  const unexpected = () => assert.fail('must not dispatch');
  const unset = fixture({ requireExplicitProfile: true });
  unset.switchMode('hybrid');
  await assert.rejects(unset.invoke('codex_run', { cwd: '/alias' }, unexpected));
  await assert.rejects(unset.invoke('codex_review', { cwd: '/alias' }, unexpected));
  assert.equal(unset.calls.length, 0);
  assert.equal(unset.records.size, 0);
  const f = fixture({ requireExplicitProfile: true, profile, catalog: async () => catalog });
  // Directly emulate SDK unknown-key stripping after receipt admission.
  for (const raw of [{ model: profile.model }, { effort: profile.effort }, { model: null }]) {
    await assert.rejects(f.guard.context.run({ used: false, authorized: {
      conversationId: 'session', revision: 1, message: { params: { name: 'codex_run', arguments: { cwd: '/alias', ...raw } } }
    } }, () => f.guard.wrap('codex_run', unexpected)({ cwd: '/alias' })));
  }
  await assert.rejects(f.invoke('codex_review', { cwd: '/alias' }, unexpected));
  assert.equal(f.calls.length, 0);
  assert.equal(f.records.size, 0);
});
