import test from 'node:test';
import assert from 'node:assert/strict';
import { GuardedTransport } from '../src/guarded-transport.mjs';

const call = (name, args = {}, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(authorize, admit) {
  const sent = [], received = [], lifecycle = [];
  const inner = {
    sessionId: 'fixture', start: async () => lifecycle.push('start'),
    close: async () => lifecycle.push('close'),
    send: async (...args) => { sent.push(args); }
  };
  const transport = new GuardedTransport(inner, authorize, admit);
  transport.onmessage = (...args) => received.push(args);
  transport.onclose = () => lifecycle.push('onclose');
  transport.onerror = error => lifecycle.push(error.message);
  return { inner, transport, sent, received, lifecycle };
}
const allow = message => ({ conversationId: 'fixture-session', message: call(message.params.name, { prompt: 'safe' }, message.id) });

test('dispatch needs explicit synchronous admission and forwards only stripped request', async () => {
  const raw = call('codex_run', { prompt: 'safe', __agy_dispatch_receipt: 'secret' });
  const context = { fixture: true };
  for (const admit of [undefined, () => false, async () => true, () => { throw Error('secret'); }]) {
    const s = setup(allow, admit);
    await s.transport.start(); s.inner.onmessage(raw, context); await tick();
    assert.equal(s.received.length, 0);
    assert.equal(s.sent.length, 1);
    assert.equal(s.sent[0][0].id, raw.id);
    assert.ok(!JSON.stringify(s.sent).includes('secret'));
  }
  const s = setup(allow, a => a.conversationId === 'fixture-session');
  await s.transport.start(); s.inner.onmessage(raw, context);
  assert.deepEqual(s.received, [[call('codex_run', { prompt: 'safe' }), context]]);
  assert.equal(s.sent.length, 0);
});

test('boundary errors, other tools and unscoped protocol operations fail closed', async () => {
  const s = setup(message => {
    if (message.params.name === 'codex_models') return { conversationId: null, message };
    if (message.params.name === 'codex_threads') return { conversationId: null, message };
    throw Error('secret');
  });
  await s.transport.start();
  const models = call('codex_models', {}, 'models');
  s.inner.onmessage(models);
  s.inner.onmessage(call('codex_threads', {}, 'threads'));
  s.inner.onmessage(call('codex_run', {}, 'run'));
  s.inner.onmessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } });
  s.inner.onmessage({ jsonrpc: '2.0', id: 'unknown', method: 'resources/read' });
  await tick();
  assert.deepEqual(s.received, [[models, undefined]]);
  assert.deepEqual(s.sent.map(([m]) => m.id), ['threads', 'run', 'unknown']);
  assert.ok(!JSON.stringify(s.sent).includes('secret'));
});

test('SDK handshake and lifecycle are forwarded without receipt or admission', async () => {
  const s = setup(() => { throw Error('unexpected authorization'); });
  await s.transport.start();
  const messages = ['initialize', 'ping', 'tools/list'].map(method => ({ jsonrpc: '2.0', method, id: method }));
  messages.push({ jsonrpc: '2.0', method: 'notifications/initialized' });
  for (const m of messages) s.inner.onmessage(m);
  assert.deepEqual(s.received.map(([m]) => m), messages);
  assert.equal(s.transport.sessionId, 'fixture');
  await s.transport.send({ jsonrpc: '2.0', id: 1, result: {} }, { relatedRequestId: 1 });
  assert.deepEqual(s.sent[0][1], { relatedRequestId: 1 });
  await s.transport.close(); s.inner.onclose(); s.inner.onerror(Error('fixture error'));
  assert.deepEqual(s.lifecycle, ['start', 'close', 'onclose', 'fixture error']);
});

test('unscoped cancellation and colliding typed IDs cannot change the original request', async () => {
  let authorizations = 0;
  const s = setup(message => { authorizations++; return allow(message); }, () => true);
  await s.transport.start();
  s.inner.onmessage(call('codex_wait', {}, 7));
  s.inner.onmessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 7, reason: 'untrusted' } });
  s.inner.onmessage(call('codex_interrupt', {}, 7));
  s.inner.onmessage({ jsonrpc: 'invalid', id: 7, method: 'ping' });
  s.inner.onmessage({ jsonrpc: '2.0', id: 7, method: 'notifications/cancelled', params: { requestId: 7 } });
  s.inner.onmessage(call('codex_status', {}, '7'));
  await tick();
  assert.deepEqual(s.received.map(([m]) => [m.id, m.params.name]), [[7, 'codex_wait'], ['7', 'codex_status']]);
  assert.equal(authorizations, 2);
  assert.equal(s.sent.length, 0);
  let finish;
  s.inner.send = () => new Promise(resolve => { finish = resolve; });
  const response = s.transport.send({ jsonrpc: '2.0', id: 7, result: {} });
  s.inner.onmessage(call('codex_interrupt', {}, 7));
  assert.equal(authorizations, 2);
  finish();
  await response;
  assert.equal(s.transport.inFlight.has(7), false);
  assert.equal(s.transport.inFlight.has('7'), true);
  s.inner.onclose();
  assert.equal(s.transport.inFlight.size, 0);
});

test('rejected ID stays occupied until its sanitized error is written', async () => {
  let authorizations = 0;
  const s = setup(message => { authorizations++; if (authorizations === 1) throw Error('private'); return allow(message); }, () => true);
  await s.transport.start();
  let finish;
  s.inner.send = message => { s.sent.push([message]); return new Promise(resolve => { finish = resolve; }); };
  s.inner.onmessage(call('codex_run', {}, 9));
  s.inner.onmessage(call('codex_run', {}, 9));
  await tick();
  assert.equal(authorizations, 1);
  assert.equal(s.received.length, 0);
  assert.equal(s.sent.length, 1);
  assert.ok(!JSON.stringify(s.sent).includes('private'));
  s.inner.onmessage(call('codex_run', {}, 9));
  assert.equal(authorizations, 1);
  finish();
  await tick();
  assert.equal(s.transport.inFlight.has(9), false);
});
