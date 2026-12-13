import test from 'node:test';
import assert from 'node:assert/strict';
import { OwnedServerRequests } from '../src/owned-server-requests.mjs';

const approval = 'item/commandExecution/requestApproval';
const question = 'item/tool/requestUserInput';
function fixture(phase = 'running') {
  const errors = [], reservation = { id: 'reservation', conversationId: 'A', threadId: 'thread', turnId: 'turn' };
  const p = { reservation, phase }, active = { ...reservation, uncertain: false };
  const bridge = { changed() {}, requests: new Map(), threads: new Map(), app: { respondError(id) { errors.push(id); } } };
  const lifecycle = { pending: new Map([[reservation.id, p]]), reservations: { owned: () => ({ active }) } };
  const gate = new OwnedServerRequests(bridge, lifecycle);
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
