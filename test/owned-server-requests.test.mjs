import test from 'node:test';
import assert from 'node:assert/strict';
import { OwnedServerRequests } from '../src/owned-server-requests.mjs';

const approval = 'item/commandExecution/requestApproval';
const question = 'item/tool/requestUserInput';
function fixture(phase = 'running', presenter = null) {
  const errors = [], reservation = { id: 'reservation', conversationId: 'A', threadId: 'thread', turnId: 'turn' };
  const p = { reservation, phase }, active = { ...reservation, uncertain: false };
  const bridge = { changed() {}, requests: new Map(), threads: new Map(), app: { respondError(id) { errors.push(id); } } };
  const lifecycle = { pending: new Map([[reservation.id, p]]), reservations: { owned: () => ({ active }) } };
  const gate = new OwnedServerRequests(bridge, lifecycle, { presenter });
  let next = 0;
  const receive = (method = approval, params = {}, rawId = 1) => gate.receive(rawId, method,
    { threadId: 'thread', turnId: 'turn', itemId: 'item', ...params }, (rawId, method, params) => {
      bridge.requests.set('req_' + (++next), { rawId, method, params, threadId: params.threadId });
    });
  const visible = () => gate.visible([...bridge.requests.keys()].map(request_id => ({ request_id })));
  return { gate, bridge, p, active, errors, receive, visible };
}
test('only exact owned live request IDs are visible and negative approvals are one-use', () => {
  const f = fixture(); f.receive();
  const [entry] = f.visible(); assert.match(entry.request_id, /^[a-f0-9-]{36}$/);
  const input = { decision: 'decline' }, args = { request_id: entry.request_id, ...input };
  for (const invalid of [{ decision: 'accept' }, { decision: 'acceptForSession' }, { answers: {} }, { request_id: 'req_1' }])
    assert.throws(() => f.gate.admit('A', { ...args, ...invalid }));
  assert.throws(() => f.gate.admit('B', args));
  const scope = f.gate.admit('A', args);
  assert.throws(() => f.gate.verify(scope, entry.request_id, { decision: 'cancel' }));
  f.gate.verify(scope, entry.request_id, input);
  assert.throws(() => f.gate.verify(scope, entry.request_id, input));
  f.bridge.requests.delete(entry.request_id);
  assert.throws(() => f.gate.admit('A', args));
});
test('foreign, legacy, never-approval, duplicate and stale requests cannot be answered', () => {
  const f = fixture();
  f.receive(approval, { threadId: 'foreign' }); f.receive(approval, { turnId: 'old' }); f.receive('execCommandApproval');
  f.bridge.threads.set('thread', { approval: 'never' }); f.receive(); f.bridge.threads.clear();
  assert.equal(f.errors.length, 4); assert.equal(f.visible().length, 0);
  f.receive(); f.receive(); assert.equal(f.errors.length, 5); assert.equal(f.visible().length, 1);
  const args = { request_id: f.visible()[0].request_id, decision: 'cancel' };
  f.active.uncertain = true; assert.throws(() => f.gate.admit('A', args));
  f.active.uncertain = false; f.p.phase = 'uncertain'; assert.throws(() => f.gate.admit('A', args));
});
test('early requests are hidden until exact turn binding; mismatched candidates are pruned', () => {
  const f = fixture('starting'); f.receive(); f.receive(approval, { turnId: 'old' }, 2);
  assert.equal(f.visible().length, 0); f.p.phase = 'running'; f.gate.prune('reservation');
  assert.deepEqual(f.errors, [2]); assert.equal(f.visible().length, 1);
  f.receive(question, {}, 3); assert.equal(f.visible().length, 2);
  const id = f.visible()[1].request_id;
  assert.throws(() => f.gate.admit('A', { request_id: id, answers: { color: 'red' } }));
  assert.throws(() => f.gate.admit('A', { request_id: id, decision: 'decline' }));
});

test('ID-only request can obtain a single exact trusted response; direct model replies remain denied', async () => {
  const f = fixture('running', async prompt => {
    assert.equal(prompt.kind, 'command'); assert.equal(prompt.request.command, 'echo test');
    assert.equal(prompt.conversationId, 'A'); assert.equal(prompt.turnId, 'turn');
    return { decision: 'accept' };
  });
  f.receive(approval, { command: 'echo test', cwd: '/project' });
  const request_id = f.visible()[0].request_id;
  assert.throws(() => f.gate.beginPrompt('B', { request_id }));
  assert.throws(() => f.gate.beginPrompt('A', { request_id, decision: 'accept' }));
  assert.throws(() => f.gate.admit('A', { request_id, decision: 'accept' }));
  const scope = f.gate.beginPrompt('A', { request_id });
  const input = await f.gate.confirm(scope);
  assert.deepEqual(input, { decision: 'accept' });
  await assert.rejects(f.gate.confirm(scope));
  assert.throws(() => f.gate.verify(scope, request_id, { decision: 'acceptForSession' }));
  f.gate.verify(scope, request_id, input);
  assert.throws(() => f.gate.verify(scope, request_id, input));
});
test('pending user dialog is exclusive and withdrawn or mutated requests cannot be answered', async () => {
  let release;
  const f = fixture('running', () => new Promise(resolve => { release = resolve; }));
  f.receive(approval, { command: 'echo first', cwd: '/project' });
  f.receive(approval, { command: 'echo second', cwd: '/project' }, 2);
  const [a,b] = f.visible().map(x => x.request_id);
  const scope = f.gate.beginPrompt('A', { request_id: a });
  const waiting = f.gate.confirm(scope);
  assert.throws(() => f.gate.beginPrompt('A', { request_id: b }));
  f.bridge.requests.delete(a); release({ decision: 'accept' });
  await assert.rejects(waiting);
  const next = f.gate.beginPrompt('A', { request_id: b });
  const waiting2 = f.gate.confirm(next);
  next.record.params.command = 'changed'; release({ decision: 'accept' });
  await assert.rejects(waiting2);
});
test('trusted question answers cannot be substituted or obtained without a presenter', async () => {
  const params = { questions: [{ id: 'color', question: 'Color?', options: [{ label: 'red' }, { label: 'blue' }] }] };
  const f = fixture('running', async () => ({ answers: { color: 'blue' } }));
  f.receive(question, params);
  const request_id = f.visible()[0].request_id;
  assert.throws(() => f.gate.admit('A', { request_id, answers: { color: 'red' } }));
  const scope = f.gate.beginPrompt('A', { request_id });
  const input = await f.gate.confirm(scope);
  assert.throws(() => f.gate.verify(scope, request_id, { answers: { color: 'red' } }));
  f.gate.verify(scope, request_id, input);
  const g = fixture(); g.receive(question, params);
  assert.throws(() => g.gate.beginPrompt('A', { request_id: g.visible()[0].request_id }));
});

test('trusted withdrawal uses exact thread and typed raw ID, invalidates a pending dialog, and retains exclusion', async () => {
  let release;
  const f = fixture('running', () => new Promise(resolve => { release = resolve; }));
  f.receive(approval, { command: 'echo test', cwd: '/project' }, 7);
  const request_id = f.visible()[0].request_id;
  const scope = f.gate.beginPrompt('A', { request_id });
  const waiting = f.gate.confirm(scope);
  for (const params of [{ requestId: 7 }, { threadId: 'foreign', requestId: 7 },
    { threadId: 'thread', requestId: '7' }, { threadId: 'thread', requestId: 8 }]) {
    assert.equal(f.gate.resolved(params), false);
    assert.equal(f.visible().length, 1);
  }
  assert.equal(f.gate.resolved({ threadId: 'thread', requestId: 7 }), true);
  assert.equal(f.gate.resolved({ threadId: 'thread', requestId: 7 }), false);
  assert.equal(f.visible().length, 0);
  assert.equal(f.active.id, 'reservation');
  release({ decision: 'accept' });
  await assert.rejects(waiting);
  assert.throws(() => f.gate.admit('A', { request_id, decision: 'cancel' }));
  assert.deepEqual(f.errors, []);
});
