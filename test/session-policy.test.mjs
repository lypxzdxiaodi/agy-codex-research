import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {SessionPolicy,preToolUse} from '../src/session-policy.mjs';
const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function setup(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agy-policy-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return new SessionPolicy(dir);}
const event=(id,name='mcp_codex_bridge_codex_run',args={})=>({conversationId:id,toolCall:{name,args}});
test('native default, explicit observation, separate sessions, persistence',t=>{
 const p=setup(t);
 assert.equal(p.read(a).mode,'native');
 assert.throws(()=>p.setMode(a,'hybrid',0),/observed/);
 p.observe(a,process.cwd());p.observe(b,process.cwd());
 p.setMode(a,'hybrid',0);
 assert.equal(new SessionPolicy(p.base).read(a).mode,'hybrid');
 assert.equal(p.read(b).mode,'native');
 assert.throws(()=>p.read('../escape'),/UUID/);
 assert.throws(()=>p.setMode(a,'native',0),/Stale/);
});
test('dispatch gate denies starts in native but leaves monitoring and unrelated native tools alone',t=>{
 const p=setup(t);p.observe(a,process.cwd());p.observe(b,process.cwd());p.setMode(a,'hybrid',0);
 assert.equal(preToolUse(p,event(a)).decision,'allow');
 assert.equal(preToolUse(p,event(b)).decision,'deny');
 assert.equal(preToolUse(p,event(a,'call_mcp_tool',{ServerName:'codex_bridge',ToolName:'codex_review'})).decision,'allow');
 p.setMode(a,'native',1);
 for(const n of ['codex_run','codex_review','codex_steer'])assert.equal(preToolUse(p,event(a,'mcp_codex_bridge_'+n)).decision,'deny');
 for(const n of ['codex_wait','codex_status','codex_interrupt'])assert.equal(preToolUse(p,event(a,'mcp_codex_bridge_'+n)).decision,'allow');
 assert.equal(preToolUse(p,event(a,'run_command')).decision,'allow');
 assert.equal(preToolUse(p,event(a,'call_mcp_tool',{ServerName:'other',ToolName:'codex_run'})).decision,'allow');
 assert.equal(preToolUse(p,event('invalid')).decision,'deny');
});
test('mode messages only on revision transition and explicitly supersede previous mode',t=>{
 const p=setup(t);
 assert.deepEqual(p.invocation(a,process.cwd()),{});
 p.setMode(a,'hybrid',0);
 const enabled=p.invocation(a,process.cwd()).injectSteps[0].systemMessage.systemMessage;
 assert.match(enabled,/ENABLED/);
 assert.match(enabled,/Task governance is independent and optional/);
 assert.doesNotMatch(enabled,/via research-delegate/);
 assert.deepEqual(p.invocation(a,process.cwd()),{});
 p.setMode(a,'native',1);
 assert.match(p.invocation(a,process.cwd()).injectSteps[0].systemMessage.systemMessage,/Supersede/);
 assert.deepEqual(p.invocation(a,process.cwd()),{});
 assert.equal(p.list().length,1);
});

test('host workspace removal or change invalidates prior revision without changing mode',t=>{
 const p=setup(t);p.observe(a,process.cwd());p.setMode(a,'hybrid',0);
 p.invocation(a,'');assert.equal(p.read(a).cwd,null);assert.equal(p.read(a).mode,'hybrid');assert.equal(p.read(a).revision,2);
 p.invocation(a,'');assert.equal(p.read(a).revision,2);
 p.invocation(a,process.cwd());assert.equal(p.read(a).cwd,path.normalize(process.cwd()));assert.equal(p.read(a).revision,3);
 assert.throws(()=>p.setMode(a,'native',1),/Stale/);
});
