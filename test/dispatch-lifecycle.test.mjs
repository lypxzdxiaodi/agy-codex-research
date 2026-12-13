import test from 'node:test';
import assert from 'node:assert/strict';
import { DispatchLifecycle } from '../src/dispatch-lifecycle.mjs';

// Pure lifecycle fixture: persistent store behavior has separate tests. These
// tests do not represent the actual bridge, desktop or Codex app-server.
function setup() {
  const calls = [], active = new Map();
  const store = {
    reserve(input) {
      calls.push(['reserve', input]);
      if (input.revision !== 7) throw Error('stale revision');
      const r = { id: 'reservation-' + (calls.length), threadId: input.threadId,
        turnId: null, workspace: { cwd: '/canonical' } };
      active.set(r.id, r); return { ...r };
    },
    bindThread(id, threadId) { calls.push(['thread', id, threadId]); const r = active.get(id); r.threadId = threadId; return { ...r }; },
    bindTurn(id, threadId, turnId) { calls.push(['turn', id, threadId, turnId]); const r = active.get(id); r.turnId = turnId; return { ...r }; },
    settle(id, threadId, turnId, status) { calls.push(['settle', id, threadId, turnId, status]); active.delete(id); },
    markUncertain(id) { calls.push(['uncertain', id]); active.get(id).uncertain = true; }
  };
  return { coordinator: new DispatchLifecycle(store), calls, active };
}
const auth = (args = { cwd: '/alias', prompt: 'fixture' }, name = 'codex_run', revision = 7) => ({
  conversationId: 'session', revision, message: { params: { name, arguments: args } }
});
const completed = (c, threadId, turnId, status = 'completed') => c.notification('turn/completed', { threadId, turn: { id: turnId, status } });

test('admission passes exact consumed revision and canonical cwd, denies unsupported starts', () => {
  const { coordinator: c, calls } = setup();
  for (const a of [auth({}, 'codex_run'), auth({ cwd: '/alias', worktree: true }), auth({ thread_id: '' }),
    auth({ cwd: '/alias', thread_id: 'thread' }, 'codex_review'), auth({ thread_id: 'thread' }, 'codex_steer')])
    assert.throws(() => c.admitStart(a));
  assert.equal(calls.length, 0);
  assert.throws(() => c.admitStart(auth(undefined, 'codex_run', 6)));
  const a = auth(), admitted = c.admitStart(a);
  assert.deepEqual(calls.at(-1), ['reserve', { conversationId: 'session', revision: 7, cwd: '/alias', threadId: null }]);
  assert.equal(admitted.message.params.arguments.cwd, '/canonical');
  assert.equal(a.message.params.arguments.cwd, '/alias');
});

test('early terminal only settles after exact trusted turn response; unrelated events ignored', () => {
  const { coordinator: c, calls, active } = setup(), { reservationId: r } = c.admitStart(auth());
  completed(c, 'thread', 'turn'); assert.equal(calls.length, 1);
  c.threadResponse(r, { thread: { id: 'thread' } });
  completed(c, 'thread', 'turn'); c.beforeTurn(r);
  completed(c, 'wrong-thread', 'turn'); completed(c, 'thread', 'old-turn');
  completed(c, 'thread', 'turn', 'failed');
  assert.equal(active.size, 1); assert.equal(calls.length, 2);
  c.turnResponse(r, { turn: { id: 'turn' } });
  assert.deepEqual(calls.slice(-2), [['turn', r, 'thread', 'turn'], ['settle', r, 'thread', 'turn', 'failed']]);
  assert.equal(active.size, 0); assert.equal(completed(c, 'thread', 'turn'), false);
});

test('owned continuation uses exact turn, errors retain reservation and unsupported notifications cannot release', () => {
  const { coordinator: c, active } = setup();
  const { reservationId: r } = c.admitStart(auth({ thread_id: 'owned', prompt: 'fixture' }));
  assert.throws(() => c.threadResponse(r, { thread: { id: 'wrong' } }));
  c.beforeTurn(r); c.turnResponse(r, { turn: { id: 'new' } });
  assert.equal(completed(c, 'owned', 'old'), false);
  assert.equal(completed(c, 'owned', 'new', 'inProgress'), false);
  c.notification('error', { threadId: 'owned', turn: { id: 'new', status: 'failed' } });
  assert.equal(active.size, 1);
  c.uncertain(r); assert.equal(active.get(r).uncertain, true);
  assert.equal(completed(c, 'owned', 'new'), false); assert.equal(active.size, 1);
});

test('normal terminal settlement and bounded/conflicting early notifications', () => {
  const { coordinator: c, active } = setup();
  const start = thread => { const { reservationId: r } = c.admitStart(auth({ thread_id: thread })); c.beforeTurn(r); return r; };
  const normal = start('normal'); c.turnResponse(normal, { turn: { id: 'turn' } });
  assert.equal(completed(c, 'normal', 'turn', 'interrupted'), true);
  const flood = start('flood'); for (let i = 0; i < 33; i++) completed(c, 'flood', 'turn-' + i);
  assert.equal(active.get(flood).uncertain, true); assert.throws(() => c.turnResponse(flood, { turn: { id: 'turn-0' } }));
  const conflict = start('conflict'); completed(c, 'conflict', 'turn'); completed(c, 'conflict', 'turn', 'failed');
  assert.equal(active.get(conflict).uncertain, true); assert.equal(active.size, 2);
});
