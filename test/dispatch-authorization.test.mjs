import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionPolicy } from '../src/session-policy.mjs';
import { issueDispatch, consumeDispatch } from '../src/dispatch-authorization.mjs';

const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const args = { prompt: 'private prompt', options: { z: [1, false], a: null } };
const event = { conversationId: a, callId: 'host-call-1', tool: 'codex_run', args, hostCwd: process.cwd() };
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-receipts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new SessionPolicy(dir);
}
function enabled(t) {
  const p = setup(t);
  for (const id of [a, b]) { p.observe(id, process.cwd()); p.setMode(id, 'hybrid', 0); }
  return p;
}
test('only observed hybrid conversations can issue; invalid or absent context denies', t => {
  const p = setup(t);
  assert.throws(() => issueDispatch(p, event, 1000));
  p.observe(a, process.cwd());
  assert.throws(() => issueDispatch(p, event, 1000));
  p.setMode(a, 'hybrid', 0);
  for (const change of [{ callId: '' }, { conversationId: '../bad' }, { tool: 'codex_threads' }, { args: [] }])
    assert.throws(() => issueDispatch(p, { ...event, ...change }, 1000));
  assert.throws(() => consumeDispatch(p, undefined, event.tool, args, 1001));
});
test('exact operation, call and conversation binding; atomic consumption persists', t => {
  const p = enabled(t), auth = issueDispatch(p, event, 1000);
  const q = new SessionPolicy(p.base);
  for (const [context, tool, input] of [
    [{ ...auth, conversationId: b }, event.tool, args],
    [{ ...auth, callId: 'other' }, event.tool, args],
    [{ ...auth, nonce: '0'.repeat(64) }, event.tool, args],
    [auth, 'codex_review', args],
    [auth, event.tool, { ...args, cwd: '/other' }],
    [auth, event.tool, { ...args, options: { z: [false, 1], a: null } }]
  ]) assert.throws(() => consumeDispatch(q, context, tool, input, 1001));
  assert.throws(() => issueDispatch(q, event, 1001));
  assert.deepEqual(consumeDispatch(q, auth, event.tool, { options: { a: null, z: [1, false] }, prompt: args.prompt }, 1002), { conversationId: a, revision: 1 });
  assert.throws(() => consumeDispatch(p, auth, event.tool, args, 1003));
  assert.throws(() => issueDispatch(p, event, 1003));
  const state = fs.readFileSync(p.file(a), 'utf8');
  for (const secret of [args.prompt, auth.nonce, event.callId]) assert.ok(!state.includes(secret));
});
test('expiry, backwards time and disable/re-enable invalidate outstanding receipts', t => {
  const p = enabled(t), auth = issueDispatch(p, event, 1000);
  assert.throws(() => consumeDispatch(p, auth, event.tool, args, 999));
  assert.throws(() => consumeDispatch(p, auth, event.tool, args, 31000));
  const next = issueDispatch(p, { ...event, callId: 'second' }, 2000);
  p.setMode(a, 'native', 1);
  assert.throws(() => consumeDispatch(p, next, event.tool, args, 2001));
  p.setMode(a, 'hybrid', 2);
  assert.throws(() => consumeDispatch(p, next, event.tool, args, 2002));
  const fresh = issueDispatch(p, { ...event, callId: 'third' }, 2003);
  assert.deepEqual(consumeDispatch(p, fresh, event.tool, args, 2004), { conversationId: a, revision: 3 });
});
test('lock contention fails closed, bounded receipts prune expired entries', t => {
  const p = enabled(t), auth = issueDispatch(p, event, 1000);
  const lock = p.file(a) + '.lock';
  fs.writeFileSync(lock, '', { flag: 'wx' });
  try { assert.throws(() => consumeDispatch(p, auth, event.tool, args, 1001)); }
  finally { fs.unlinkSync(lock); }
  consumeDispatch(p, auth, event.tool, args, 1002);
  for (let i = 0; i < 63; i++) issueDispatch(p, { ...event, callId: 'call-' + i }, 1003);
  assert.throws(() => issueDispatch(p, { ...event, callId: 'overflow' }, 1004));
  issueDispatch(p, { ...event, callId: 'new' }, 31003);
  assert.equal(p.read(a).dispatchReceipts.length, 1);
});

test('native reconciliation receipts bind revision, tool and arguments without permitting new instructions', t => {
  const p = enabled(t);
  p.setMode(a, 'native', 1);
  const input = { thread_ids: ['owned'] };
  const scope = { ...event, tool: 'codex_status', args: input };
  const auth = issueDispatch(p, scope, 1000);
  assert.throws(() => consumeDispatch(p, auth, 'codex_wait', input, 1001));
  assert.throws(() => consumeDispatch(p, auth, scope.tool, { thread_ids: ['foreign'] }, 1001));
  assert.deepEqual(consumeDispatch(p, auth, scope.tool, input, 1001), { conversationId: a, revision: 2 });
  assert.throws(() => issueDispatch(p, { ...event, tool: 'codex_steer', callId: 'steer' }, 1002));
  const stop = issueDispatch(p, { ...event, tool: 'codex_interrupt', args: { thread_id: 'owned' }, callId: 'stop' }, 1002);
  p.setMode(a, 'hybrid', 2);
  assert.throws(() => consumeDispatch(p, stop, 'codex_interrupt', { thread_id: 'owned' }, 1003));
});

test('new work requires current host cwd; workspace changes invalidate outstanding receipts',t=>{
 const p=enabled(t);
 for(const hostCwd of [undefined,'',path.dirname(process.cwd())+path.sep+'other-workspace'])
   assert.throws(()=>issueDispatch(p,{...event,hostCwd},1000));
 const auth=issueDispatch(p,event,1000);
 p.invocation(a,'');assert.throws(()=>consumeDispatch(p,auth,event.tool,args,1001));
 assert.throws(()=>issueDispatch(p,{...event,callId:'empty'},1002));
 // Existing owned work may still reconcile without a workspace; ownership is separate.
 const stop=issueDispatch(p,{...event,tool:'codex_interrupt',args:{thread_id:'owned'},callId:'stop',hostCwd:''},1003);
 assert.deepEqual(consumeDispatch(p,stop,'codex_interrupt',{thread_id:'owned'},1004),{conversationId:a,revision:2});
 p.invocation(a,process.cwd());assert.throws(()=>consumeDispatch(p,auth,event.tool,args,1005));
});
