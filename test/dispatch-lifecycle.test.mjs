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
        turnId: null, workspace: { cwd: '/canonical' }, ...(input.taskSelection?{task:input.taskSelection}:{}) };
      active.set(r.id, r); return { ...r };
    },
    bindThread(id, threadId) { calls.push(['thread', id, threadId]); const r = active.get(id); r.threadId = threadId; return { ...r }; },
    bindTurn(id, threadId, turnId) { calls.push(['turn', id, threadId, turnId]); const r = active.get(id); r.turnId = turnId; return { ...r }; },
    recordTaskReroute(id, observation) { calls.push(['reroute', id, observation]); },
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

test('governed reroutes require exact trusted turn binding, preserve early evidence before terminal and ignore foreign events',()=>{
  const {coordinator:c,calls}=setup();
  const {reservationId:r}=c.admitStart(auth({thread_id:'owned',prompt:'fixture',sandbox:'workspace-write',
    agy_task:{taskId:1,taskRevision:1,linkCount:1}}));
  const route={threadId:'owned',turnId:'new',fromModel:'selected',toModel:'routed',reason:'private reason'};
  const send=x=>c.notification('model/rerouted',x);
  send(route);c.beforeTurn(r);
  send({...route,threadId:'foreign'});send({...route,turnId:'old'});send(route);send(route);
  assert.equal(calls.length,1);
  c.turnResponse(r,{turn:{id:'new'}});
  assert.deepEqual(calls.slice(-2),[['turn',r,'owned','new'],['reroute',r,{source:'model/rerouted',threadId:'owned',turnId:'new',fromModel:'selected',toModel:'routed'}]]);
  send({...route,turnId:'old'});send({...route,toModel:'other'});
  assert.equal(calls.at(-1)[2].toModel,'other');
  completed(c,'owned','new'); const n=calls.length;send(route);assert.equal(calls.length,n);
  const second=c.admitStart(auth({thread_id:'second',prompt:'fixture',sandbox:'workspace-write',agy_task:{taskId:2,taskRevision:1,linkCount:1}})).reservationId;
  c.beforeTurn(second);
  for(let i=0;i<33;i++)send({...route,threadId:'second',toModel:'m'+i});
  assert.equal(calls.at(-1)[0],'uncertain');
  assert.throws(()=>c.turnResponse(second,{turn:{id:'new'}}));
});
test('early reroute is flushed before matching early completion; no routing write for ordinary task',()=>{
  const {coordinator:c,calls}=setup();
  const {reservationId:r}=c.admitStart(auth({thread_id:'owned',prompt:'fixture',agy_task:{taskId:1,taskRevision:1,linkCount:1},sandbox:'workspace-write'}));
  c.beforeTurn(r);
  const p={threadId:'owned',turnId:'turn',fromModel:'a',toModel:'b'};
  c.notification('model/rerouted',p);
  completed(c,'owned','turn');
  c.turnResponse(r,{turn:{id:'turn'}});
  assert.deepEqual(calls.slice(-3).map(x=>x[0]),['turn','reroute','settle']);
  const ordinary=c.admitStart(auth({thread_id:'ordinary',prompt:'fixture'})).reservationId;
  c.beforeTurn(ordinary);c.turnResponse(ordinary,{turn:{id:'turn'}});
  const n=calls.length;c.notification('model/rerouted',{...p,threadId:'ordinary'});assert.equal(calls.length,n);
});
