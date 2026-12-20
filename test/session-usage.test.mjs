import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {SessionPolicy} from '../src/session-policy.mjs';
import {sessionUsage,latestReport,exactResult} from '../src/session-usage.mjs';
import {codexWindows,googleWindows,quotaReader,readCodexWindows} from '../src/usage-limits.mjs';

const now=new Date(2026,2,11,12).getTime();
const stamp=n=>new Date(now-n*86400000).toISOString();
const row=x=>JSON.stringify(x)+'\n';
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'usage-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const id=randomUUID(),threadId=randomUUID(),brain=path.join(root,'brain'),policy=new SessionPolicy(path.join(root,'policy'),brain);
  const file=path.join(brain,id,'.system_generated','logs','transcript.jsonl');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const sessions=path.join(root,'sessions','2026','03','11');
  fs.mkdirSync(sessions,{recursive:true});
  const rollout=(id=threadId)=>path.join(sessions,'rollout-2026-03-11T12-00-00-'+id+'.jsonl');
  const state={owners:[],active:[]};
  const read=()=>sessionUsage(policy,{read:()=>state},id,root,now);
  return {id,threadId,policy,state,file,rollout,read,root};
}
const step=(step_index,n=0)=>({type:'PLANNER_RESPONSE',source:'MODEL',status:'DONE',model:'gemini-4-neon-low',created_at:stamp(n),step_index,
  input_tokens:15,cache_read_tokens:85,output_tokens:5,thinking:'private'});
test('Gemini meter counts completed Gemini steps once, with cache separate, day/7-day and trend',t=>{
  const f=fixture(t);
  fs.writeFileSync(f.file,[step(0),step(1,4),step(2,9),step(0),{...step(3),model:'another-provider'},
    {...step(4),status:'ERROR'}, {...step(5),type:'SYSTEM_MESSAGE'}].map(row).join(''));
  const data=f.read();
  assert.deepEqual(data.gemini.session,{input:45,cached:255,output:15,requests:3});
  assert.equal(data.gemini.week.requests,2);assert.equal(data.gemini.today.requests,1);
  assert.deepEqual(data.gemini.trend,[0,0,5,0,0,0,5]);
  assert.equal(data.codex.session.requests,0);assert.equal(data.status,'none');
  assert.doesNotMatch(JSON.stringify(data),/private|neon|thread_id/);
  fs.appendFileSync(f.file,row(step(6))+'{');
  assert.equal(f.read().gemini.session.requests,4);assert.ok(f.read().gemini.partial);
});
test('retries sharing a step number count once per response and expose cold inputs',t=>{
  const f=fixture(t),a=step(10),b={...a,created_at:new Date(now+3000).toISOString(),cache_read_tokens:0};
  fs.writeFileSync(f.file,[a,b,b].map(row).join(''));
  const m=f.read().gemini;
  assert.equal(m.session.requests,2);
  assert.deepEqual(m.coldToday,{requests:1,input:15});
});
test('explicit latest result requires exact owner, terminal event, no active turn and intact logs',t=>{
  const f=fixture(t),id=f.id,threadId=f.threadId;
  const result=()=>latestReport({read:()=>f.state},id,f.root);
  const meta=row({type:'session_meta',payload:{id:threadId}});
  const event=row({timestamp:stamp(0),type:'event_msg',payload:{type:'task_complete',last_agent_message:'测试完成'}});
  fs.writeFileSync(f.rollout(),meta+event);
  assert.throws(result);
  f.state.owners.push({conversationId:id,threadId});
  assert.equal(result().text,'测试完成');
  assert.doesNotMatch(JSON.stringify(f.read()),/测试完成/);
  f.state.active.push({conversationId:id});assert.throws(result);f.state.active=[];
  fs.appendFileSync(f.rollout(),row({timestamp:stamp(0),type:'event_msg',payload:{type:'task_started'}}));
  assert.throws(result);
  fs.writeFileSync(f.rollout(),meta.replace(threadId,randomUUID())+event);assert.throws(result);
});
test('automatic reports require an exact terminal turn, ignoring later turns',t=>{
  const f=fixture(t),turn=randomUUID();
  const event=(id,text)=>row({type:'event_msg',payload:{type:'task_complete',turn_id:id,last_agent_message:text}});
  fs.writeFileSync(f.rollout(),row({type:'session_meta',payload:{id:f.threadId}})+event(turn,'验证')+event(randomUUID(),'other'));
  assert.equal(exactResult(f.root,f.threadId,turn),'验证');
  assert.equal(exactResult(f.root,f.threadId,randomUUID()),null);
});
test('Codex meter binds both the owned filename and payload, ignoring totals and duplicated records',t=>{
  const {id,threadId,rollout,read,state}=fixture(t);
  const other=randomUUID();
  state.owners.push({conversationId:id,threadId},{conversationId:randomUUID(),threadId:other});
  const usage={input_tokens:100,cached_input_tokens:40,output_tokens:6,total_tokens:106};
  const record=(thread_id,response_id)=>row({timestamp:stamp(0),type:'token_usage_record',
    payload:{thread_id,response_id,usage,thread_token_usage:{input_tokens:999}}});
  fs.writeFileSync(rollout(),row({type:'session_meta',payload:{id:threadId}})+record(threadId,'a')+record(threadId,'a')+
    record(other,'b')+record(threadId,'c')+row({timestamp:stamp(0),type:'event_msg',payload:{type:'task_complete'}}));
  fs.writeFileSync(rollout(other),record(threadId,'not-owned'));
  const output=read();
  assert.deepEqual(output.codex.session,{requests:2,input:200,cached:80,output:12});
  assert.equal(output.status,'completed');assert.equal(output.threads,1);
  assert.ok(!JSON.stringify(output).includes(threadId));
  state.active.push({conversationId:id,turnId:'running'});assert.equal(read().status,'running');
  state.active[0].uncertain=true;assert.equal(read().status,'uncertain');
  fs.linkSync(rollout(),rollout(randomUUID()));
  assert.equal(read().codex.session.requests,0);assert.ok(read().codex.partial);
});
test('read-only limit lookup checks duration, not slot, and closes even on failure',async()=>{
  const sample={rateLimits:{primary:{usedPercent:47,windowDurationMins:10080,resetsAt:1000},secondary:{windowDurationMins:300,usedPercent:12}}};
  const calls=[];
  const data=await readCodexWindows(()=>({call:async method=>{calls.push(method);return sample},close(){calls.push('closed')}}));
  assert.deepEqual(calls,['account/rateLimits/read','closed']);
  assert.deepEqual(data[0],{minutes:10080,used:47,reset:1000000});
  assert.deepEqual(codexWindows({rateLimits:{primary:{usedPercent:101,windowDurationMins:10080}}}),[]);
  await assert.rejects(readCodexWindows(()=>({call(){throw Error()},close(){calls.push('closed')}})));
  assert.equal(calls.length,3);
});
test('official agy buckets count only Gemini and convert remaining fractions to used percentages',()=>{
  const buckets=[{window:'weekly',remaining_fraction:0.3456,reset_time:stamp(0)},
    {window:'5h',remaining_fraction:1},{window:'weekly',remaining_fraction:50},{window:'hourly',remaining_fraction:0}];
  const groups=[{name:'Gemini Models',buckets},{name:'Other Models',buckets}];
  assert.deepEqual(googleWindows({command:{data:{groups}}}),[
    {minutes:10080,used:65.44,reset:now,group:'Gemini Models'},
    {minutes:300,used:0,reset:null,group:'Gemini Models'}]);
  assert.deepEqual(googleWindows({error:'no account'}),[]);
});
test('quota lookups coalesce concurrent clicks, isolate failures and expire stale snapshots',async()=>{
  let at=now,n=0;
  const read=quotaReader(async()=>{throw Error('private')},async()=>++n===1?[{minutes:10080,used:73}]:[],()=>at);
  const [a,b]=await Promise.all([read(),read()]);
  assert.deepEqual(a,b);assert.equal(n,1);assert.equal(a.gemini,null);
  assert.equal((await read()).codex.stale,false);assert.equal(n,1);
  at+=16000;assert.equal((await read()).codex.stale,true);assert.equal(n,2);
  at+=900000;assert.equal((await read()).codex,null);
});
