import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionPolicy } from '../src/session-policy.mjs';
import { authorizeHook, authorizeBridgeRequest, RECEIPT_KEY } from '../src/dispatch-boundary.mjs';

const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const args = { prompt: 'fixture', cwd: '/fixture', options: { a: [1, 2] } };
const request = (name, input) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input } });
const event = (id, name, input, callId = 'call-1') => ({ hookEventName: 'PreToolUse', conversationId: id, cwd: process.cwd(), toolCall: { id: callId, name, args: input } });
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-boundary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const p = new SessionPolicy(dir);
  p.observe(a, process.cwd()); p.observe(b, process.cwd()); p.setMode(a, 'hybrid', 0);
  return p;
}
test('eager and lazy shallow overwrite reach raw boundary, strip receipt, reject replay', t => {
  const p = setup(t);
  for (const server of ['codex_bridge', 'agy-codex-research_bridge']) {
    for (const lazy of [false, true]) {
      const input = lazy ? { ServerName: server, ToolName: 'codex_run', Arguments: args } : args;
      const e = event(a, lazy ? 'call_mcp_tool' : `mcp_${server}_codex_run`, input, `${server}-${lazy}`);
      const hook = authorizeHook(p, e, 1000);
      assert.equal(hook.decision, 'allow');
      const merged = { ...input, ...hook.overwrite };
      const raw = lazy ? merged.Arguments : merged;
      const m = request('codex_run', raw);
      const result = authorizeBridgeRequest(new SessionPolicy(p.base), m, 1001);
      assert.deepEqual(result, { conversationId: a, revision: 1, message: request('codex_run', args) });
      assert.ok(!JSON.stringify(result).includes(raw[RECEIPT_KEY].nonce));
      assert.throws(() => authorizeBridgeRequest(p, m, 1002));
    }
  }
});
test('optional host toolSummary is UI-only; no other raw arguments may change',t=>{
  const p=setup(t);
  for(const lazy of [false,true]){
    const raw={...args,toolSummary:'describe the task'};
    const e=event(a,lazy?'call_mcp_tool':'mcp_codex_bridge_codex_run',
      lazy?{ServerName:'codex_bridge',ToolName:'codex_run',Arguments:raw}:raw,String(lazy));
    const {overwrite}=authorizeHook(p,e,1000);
    const fields=lazy?overwrite.Arguments:overwrite;
    const wire={...args,[RECEIPT_KEY]:fields[RECEIPT_KEY]};
    for(const change of [{prompt:'changed'},{cwd:'other'},{sandbox:'workspace-write'},{extra:true},{toolSummary:{x:1}}])
      assert.throws(()=>authorizeBridgeRequest(p,request('codex_run',{...wire,...change}),1001));
    if(lazy)wire.toolSummary='other label';
    const result=authorizeBridgeRequest(p,request('codex_run',wire),1002);
    assert.deepEqual(result.message.params.arguments,args);
    assert.throws(()=>authorizeBridgeRequest(p,request('codex_run',wire),1003));
  }
});
test('missing, forged, modified, expired, disabled and cross-session receipts fail closed', t => {
  const p = setup(t), name = 'mcp_codex_bridge_codex_run';
  assert.equal(authorizeHook(p, event(b, name, args), 1000).decision, 'deny');
  assert.equal(authorizeHook(p, event(a, name, { ...args, [RECEIPT_KEY]: {} }), 1000).decision, 'deny');
  assert.equal(authorizeHook(p, event(a, name, args, ''), 1000).decision, 'deny');
  const raw = { ...args, ...authorizeHook(p, event(a, name, args), 1000).overwrite };
  const receipt = raw[RECEIPT_KEY];
  for (const m of [request('codex_run', args), request('codex_run', { ...raw, prompt: 'changed' }),
    request('codex_review', raw), request('codex_run', { ...raw, [RECEIPT_KEY]: { ...receipt, conversationId: b } }),
    request('codex_run', { ...raw, [RECEIPT_KEY]: { ...receipt, nonce: '0'.repeat(64) } })])
    assert.throws(() => authorizeBridgeRequest(p, m, 1001));
  assert.throws(() => authorizeBridgeRequest(p, request('codex_run', raw), 31000));
  p.setMode(a, 'native', 1); p.setMode(a, 'hybrid', 2);
  assert.throws(() => authorizeBridgeRequest(p, request('codex_run', raw), 1002));
});
test('all remaining bridge tools explicitly blocked until ownership, unrelated host tools unaffected', t => {
  const p = setup(t);
  for (const name of ['codex_worktree','codex_compact','codex_threads','future_tool']) {
    assert.equal(authorizeHook(p, event(a, `mcp_codex_bridge_${name}`, {})).decision, 'deny');
    assert.throws(() => authorizeBridgeRequest(p, request(name, {})));
  }
  assert.equal(authorizeHook(p, event(b, 'mcp_codex_bridge_codex_models', {})).decision, 'allow');
  assert.deepEqual(authorizeBridgeRequest(p, request('codex_models', {})), { conversationId: null, message: request('codex_models', {}) });
  assert.equal(authorizeHook(p, event(b, 'run_command', {})).decision, 'allow');
  assert.equal(authorizeHook(p, event(b, 'call_mcp_tool', { ServerName: 'unrelated', ToolName: 'codex_run' })).decision, 'allow');
  assert.equal(authorizeHook(p, event(a, 'call_mcp_tool', { ServerName: 'codex_bridge', ToolName: 'codex_run', Arguments: '{}' })).decision, 'deny');
  assert.throws(() => authorizeBridgeRequest(p, { ...request('codex_run', {}), id: undefined, params: null }));
});

test('native owned-work receipt path carries only scoped context; backend must still check ownership', t => {
  const p = setup(t);
  const input = { thread_ids: ['owned'] };
  const hook = authorizeHook(p, event(b, 'mcp_codex_bridge_codex_status', input), 1000);
  assert.equal(hook.decision, 'allow');
  assert.throws(() => authorizeBridgeRequest(p, request('codex_status', input), 1001));
  assert.deepEqual(authorizeBridgeRequest(p, request('codex_status', { ...input, ...hook.overwrite }), 1001),
    { conversationId: b, revision: 0, message: request('codex_status', input) });
  assert.equal(authorizeHook(p, event(b, 'mcp_codex_bridge_codex_steer', { thread_id: 'owned', prompt: 'new instruction' }, 'steer'), 1001).decision, 'deny');
});

test('respond needs a single-use scoped receipt in either mode; receipt does not grant response authority', t => {
  const p = setup(t);
  const input = { request_id: 'owned-request', decision: 'decline' };
  for (const session of [a, b]) {
    for (const lazy of [false, true]) {
      const name = 'codex_respond';
      const hook = authorizeHook(p, event(session, lazy ? 'call_mcp_tool' : 'mcp_codex_bridge_' + name,
        lazy ? { ServerName: 'codex_bridge', ToolName: name, Arguments: input } : input,
        session + '-respond-' + lazy), 1000);
      assert.equal(hook.decision, 'allow');
      const raw = lazy ? hook.overwrite.Arguments : { ...input, ...hook.overwrite };
      const receipt = raw[RECEIPT_KEY];
      assert.throws(() => authorizeBridgeRequest(p, request(name, input), 1001));
      assert.throws(() => authorizeBridgeRequest(p, request(name, { ...raw, decision: 'accept' }), 1001));
      assert.throws(() => authorizeBridgeRequest(p, request(name, { ...raw, [RECEIPT_KEY]: {
        ...receipt, conversationId: session === a ? b : a
      } }), 1001));
      assert.deepEqual(authorizeBridgeRequest(p, request(name, raw), 1001),
        { conversationId: session, revision: session === a ? 1 : 0, message: request(name, input) });
      assert.throws(() => authorizeBridgeRequest(p, request(name, raw), 1002));
    }
  }
});

test('recovery receipts bind exact thread in either mode and are not user consent', t => {
  const p = setup(t), name = 'codex_recover', input = { thread_id: 'owned' };
  for (const session of [a, b]) for (const lazy of [false, true]) {
    const e = event(session, lazy ? 'call_mcp_tool' : 'mcp_codex_bridge_' + name,
      lazy ? { ServerName: 'codex_bridge', ToolName: name, Arguments: input } : input,
      session + '-recover-' + lazy);
    const hook = authorizeHook(p, e, 1000);
    assert.equal(hook.decision, 'allow');
    const raw = lazy ? hook.overwrite.Arguments : { ...input, ...hook.overwrite };
    assert.throws(() => authorizeBridgeRequest(p, request(name, input), 1001));
    assert.throws(() => authorizeBridgeRequest(p, request(name, { ...raw, thread_id: 'foreign' }), 1001));
    assert.deepEqual(authorizeBridgeRequest(p, request(name, raw), 1001),
      { conversationId: session, revision: session === a ? 1 : 0, message: request(name, input) });
    assert.throws(() => authorizeBridgeRequest(p, request(name, raw), 1002));
  }
});

test('trusted hook cwd missing or mismatched denies new starts, native tools unaffected',t=>{
 const p=setup(t), e=event(a,'mcp_codex_bridge_codex_run',args);
 for(const cwd of [undefined,'',path.join(process.cwd(),'different')])
   assert.equal(authorizeHook(p,{...e,cwd},1000).decision,'deny');
 assert.equal(authorizeHook(p,e,1000).decision,'allow');
 p.invocation(a,'');assert.equal(authorizeHook(p,e,1001).decision,'deny');
 assert.equal(authorizeHook(p,{...event(a,'run_command',{}),cwd:''},1001).decision,'allow');
});
