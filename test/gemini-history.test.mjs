import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {SessionPolicy} from '../src/session-policy.mjs';
import {ControlPanel} from '../src/control-panel.mjs';
import {capture,discover,conversationTitle} from '../src/gemini-history.mjs';
import {clickDecision,directPanelEnabled} from '../src/panel-clicks.mjs';

const user=content=>({type:'USER_INPUT',source:'USER_EXPLICIT',content:'<USER_REQUEST>'+content+'</USER_REQUEST><ADDITIONAL_METADATA>hidden'});
const reply=content=>({type:'PLANNER_RESPONSE',source:'MODEL',thinking:'hidden',content});
const line=item=>JSON.stringify({status:'DONE',...item})+'\n';
const profile={model:'fixture',effort:'low'};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'agy-history-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const id=randomUUID(),brain=path.join(dir,'brain'),policy=new SessionPolicy(path.join(dir,'policy'),brain);
  const log=path.join(brain,id,'.system_generated','logs','transcript.jsonl');
  fs.mkdirSync(path.dirname(log),{recursive:true});
  fs.writeFileSync(log,[user('最初需求'),{type:'SYSTEM_MESSAGE',content:'hidden'.repeat(40000)},user('最新问题'),reply('已完成'),
    {...reply('hidden'),tool_calls:[{}]},reply('password: hidden'),user('sk-123456789012'),{...reply('hidden'),status:'ERROR'}].map(line).join(''));
  const seen=[];
  const panel=new ControlPanel(policy,null,async p=>{
    seen.push(p);
    return {decision:({'panel-history':'view-history','panel-prepare':'prepare-history','panel-cancel-history':'cancel-history'})[p.kind]};
  },async()=>[{model:profile.model,efforts:['low']}]);
  const pick=async()=> (await panel.history({})).items[0];
  const stage=async(action='handoff')=>panel.prepare({key:(await pick()).key,action,...profile});
  return {id,dir,brain,policy,log,panel,seen,pick,stage};
}
test('bounded extractive handoff pinned to approved bytes, never included in hook or stored as text',async t=>{
  const {id,dir,policy,log,panel,seen,stage}=fixture(t);
  assert.deepEqual(await stage(),{conversationId:id,status:'pending'});
  assert.equal(seen[1].excerpts.length,3);
  assert.doesNotMatch(JSON.stringify(seen),/hidden|sk-123/);
  assert.doesNotMatch(fs.readFileSync(policy.file(id)+'.pending','utf8'),/需求|已完成/);
  assert.equal(policy.read(id).observed,false);
  assert.deepEqual(policy.list(),[]);
  assert.deepEqual(policy.invocation(randomUUID(),dir),{});
  fs.appendFileSync(log,line(user('later addition')));
  const hook=JSON.stringify(policy.invocation(id,dir,log));
  assert.match(hook,/ENABLED/);assert.doesNotMatch(hook,/需求|已完成|later addition/);
  assert.deepEqual(policy.invocation(id,dir,log),{});
  assert.deepEqual(policy.read(id).modelPreference,profile);
  assert.doesNotMatch(JSON.stringify(await panel.history({})),/最新问题|已完成/);
  assert.doesNotMatch(fs.readFileSync(policy.file(id),'utf8'),/需求|已完成/);
  assert.equal(policy.takeHistory(id,1,dir),seen[1].excerpts.join('\n'));
  assert.equal(policy.takeHistory(id,1,dir),null);
});
test('wrong event, workspace, replaced transcript or expired selection cannot enable',async t=>{
  for(const kind of ['path','workspace','modified','expired']){
    const {id,policy,dir,log,stage}=fixture(t);await stage();
    if(kind==='modified')fs.writeFileSync(log,line(user('different')));
    if(kind==='expired')fs.writeFileSync(policy.file(id)+'.pending',JSON.stringify({...policy.pending(id),expires:1}));
    assert.deepEqual(policy.invocation(id,kind==='workspace'?'':dir,kind==='path'?dir:log),{});
    assert.equal(policy.read(id).mode,'native');
  }
});
test('selection required, stale catalog, cancellation and stale snapshot do not write',async t=>{
  const {id,policy,panel,log,pick,stage}=fixture(t);
  await assert.rejects(panel.prepare({key:randomUUID(),action:'handoff',...profile}));
  const {key}=await pick();
  await assert.rejects(panel.prepare({key,action:'handoff',...profile,effort:'other'}));
  fs.appendFileSync(log,line(user('later')));
  await assert.rejects(panel.prepare({key,action:'handoff',...profile}));
  assert.equal(policy.pending(id),null);
  await stage();
  const pending=await pick();assert.equal(pending.pending,true);
  await panel.prepare({key:pending.key,action:'cancel'});
  assert.equal(policy.pending(id),null);
  const saved=panel.presenter;
  panel.presenter=async()=>({decision:'cancel'});
  await assert.rejects(panel.history({}));
  panel.presenter=saved;
  const k=(await pick()).key;
  panel.presenter=async()=>({decision:'cancel'});
  await assert.rejects(panel.prepare({key:k,action:'handoff',...profile}));
  assert.equal(policy.pending(id),null);
});
test('observed revision CAS, no-sharing mode and changed log fail closed',async t=>{
  const {id,policy,dir,log,stage,pick,panel}=fixture(t);
  const {key}=await pick();
  policy.observe(id,dir);
  await assert.rejects(panel.prepare({key,action:'enable',...profile}));
  assert.equal((await stage('enable')).status,'enabled');
  assert.equal(policy.takeHistory(id,1,dir),null);
  await stage();
  fs.writeFileSync(log,line(user('different')));
  assert.equal(policy.takeHistory(id,2,dir),null);
  await stage();
  policy.setMode(id,'native',3);
  assert.equal(policy.takeHistory(id,3,dir),null);
});
test('direct click policy fails closed, never grants execution, recovery or governance writes',t=>{
  const {dir}=fixture(t);
  assert.equal(directPanelEnabled(dir),false);
  const file=path.join(dir,'panel-preferences.json');
  fs.writeFileSync(file,'{"directPanelClicks":"true"}');
  assert.equal(directPanelEnabled(dir),false);
  fs.writeFileSync(file,'{"directPanelClicks":true}');
  assert.equal(directPanelEnabled(dir),true);
  for(const kind of ['command','question','recovery','governance-opt-in','governance-approve-task','governance-accept-task','other'])
    assert.equal(clickDecision(kind),undefined);
  assert.equal(clickDecision('panel-mode'),'change-mode');
});
test('inline handoff requires a matching preview, pinned text and profile',async t=>{
  const {panel,policy,id,pick,log}=fixture(t);
  const args={key:(await pick()).key,...profile};
  await assert.rejects(panel.prepare({...args,action:'preview'}));
  await assert.rejects(panel.prepare({...args,action:'handoff'},undefined,true));
  const p=await panel.prepare({...args,action:'preview'},undefined,true);
  const send={...args,action:'handoff',previewId:p.previewId};
  await assert.rejects(panel.prepare({...send,effort:'other'},undefined,true));
  fs.appendFileSync(log,line(user('later')));
  await assert.rejects(panel.prepare(send,undefined,true));
  assert.equal(policy.pending(id),null);
});
test('title follows exact annotation ID and changes without caching, links and bad data fall back',t=>{
  const {dir,id,brain}=fixture(t);
  const file=path.join(dir,'annotations',id+'.pbtxt');
  fs.mkdirSync(path.dirname(file));
  assert.equal(conversationTitle(brain,id),'');
  fs.writeFileSync(file,'title:"测试 \\"A\\"\\n记录" pinned:true');
  assert.equal(conversationTitle(brain,id),'测试 "A" 记录');
  assert.equal(conversationTitle(brain,randomUUID()),'');
  assert.equal(conversationTitle(brain,'../'+id),'');
  fs.writeFileSync(file,'title: "renamed"');
  assert.equal(conversationTitle(brain,id),'renamed');
  fs.writeFileSync(file,'other:{title:"wrong"}');
  assert.equal(conversationTitle(brain,id),'');
  fs.writeFileSync(file,'title:"hidden"');
  fs.linkSync(file,path.join(dir,'duplicate'));
  assert.equal(conversationTitle(brain,id),'');
});
test('history distinguishes pending, applied, changed and native modes without mutating',async t=>{
  const {policy,dir,id,stage,pick,log}=fixture(t);
  assert.equal((await pick()).mode,'native');
  await stage('enable');
  assert.equal((await pick()).pending,true);
  assert.equal(policy.read(id).observed,false);
  policy.invocation(id,dir,log);
  const item=await pick();
  assert.equal(item.mode,'hybrid');assert.equal(item.applied,true);
  assert.equal(item.pending,false);assert.deepEqual(item.modelPreference,profile);
  policy.setGovernanceEnabled(id,true,1);
  assert.equal((await pick()).governanceEnabled,true);assert.equal((await pick()).applied,false);
  policy.setMode(id,'native',2);
  assert.equal((await pick()).mode,'native');
});
test('history discovery refuses traversal, links and untrusted types',t=>{
  const {id,brain,log,dir}=fixture(t);
  assert.throws(()=>capture(brain,'../'+id));
  fs.writeFileSync(log,line({...user('hidden'),source:'MODEL'})+'{invalid');
  assert.equal(capture(brain,id).draft,'');
  fs.linkSync(log,path.join(dir,'hardlink'));
  assert.equal(discover(brain).length,0);
});
