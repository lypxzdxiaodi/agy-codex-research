import test from 'node:test';
import assert from 'node:assert/strict';
import {PanelInteraction} from '../src/panel-interaction.mjs';
import {PanelClientRequest} from '../src/panel-client-request.mjs';
import {runPromptProcess} from '../src/prompt-process.mjs';
import {PROMPT_MS,PANEL_MS,CLIENT_MS} from '../src/interaction-budget.mjs';
import fs from 'node:fs';
import vm from 'node:vm';
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',id2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
test('browser timers receive a valid receiver and two successive panel requests reach the host',async()=>{
 const source=fs.readFileSync(new URL('../src/panel-client-request.mjs',import.meta.url),'utf8');
 const timers=new Set();
 function checkReceiver(receiver){
   if(receiver!==undefined && receiver!==globalThis)throw new TypeError('Illegal invocation');
 }
 const BrowserClient=vm.runInNewContext("'use strict';\n"+source.replace(/^import .*$/m,'').replace('export class','class')+'\nPanelClientRequest',{
   AbortController,CLIENT_MS,InteractionError:Error,performance,
   setTimeout(fn){checkReceiver(this);timers.add(fn);return fn},
   clearTimeout(fn){checkReceiver(this);timers.delete(fn)}
 });
 const calls=[];
 const p=new BrowserClient(async name=>{calls.push(name);return {structuredContent:{selection:null}}},{id:()=>id});
 for(let i=0;i<2;i++){
   assert.equal((await p.run('panel_list',{})).selection,null);
   assert.equal(p.current,null);assert.equal(timers.size,0);
 }
 assert.deepEqual(calls,['panel_list','panel_list']);
});
test('setup failures never wedge the next panel click or leak the deadline',async()=>{
 const c=clock();let first=true;
 const p=new PanelClientRequest(async()=>({structuredContent:{selection:null}}),{
   ...c,id:()=>id,onStage(){if(first){first=false;throw Error('stage failed')}}
 });
 await assert.rejects(p.run('panel_list',{}),/unavailable/);
 assert.equal(p.current,null);assert.equal(c.timers.size,0);
 assert.equal((await p.run('panel_list',{})).selection,null);
});
function clock(){
 let now=0;const timers=new Map();
 return {now:()=>now,schedule:(fn,ms)=>{const key={};timers.set(key,{fn,at:now+ms});return key},unschedule:key=>timers.delete(key),
  advance(ms){now+=ms;for(const [key,timer]of [...timers])if(timer.at<=now){timers.delete(key);timer.fn()}},timers}
}
test('server deadlines precede client timeout, cancel rejects late positive result and keeps pending until cleanup',async()=>{
 assert.ok(PROMPT_MS<PANEL_MS&&PANEL_MS<CLIENT_MS&&CLIENT_MS<60000);
 const c=clock(),events=[],p=new PanelInteraction({...c,log:d=>events.push(d)});
 const d=deferred();let signal;
 const result=p.run(id,null,s=>{signal=s;return d.promise});
 assert.equal(p.status(id).stage,'received');
 p.progress(signal,'window_visible');
 assert.equal(p.status(id).stage,'window_visible');
 assert.equal((await p.run(id2,null,()=>assert.fail())).diagnostic.category,'busy');
 p.cancel(id2);assert.equal(signal.aborted,false);
 assert.equal(p.cancel(id).stage,'cancelling');assert.equal(signal.aborted,true);
 assert.equal((await p.run(id2,null,()=>assert.fail())).diagnostic.category,'cancelled');
 d.resolve({decision:'view'});assert.equal((await result).diagnostic.category,'cancelled');
 assert.equal(p.status(id).stage,'not_pending');
 assert.deepEqual(await p.run(null,null,()=>({ok:true})),{result:{ok:true}});
 assert.equal(c.timers.size,0);
 assert.ok(events.every(e=>Object.keys(e).every(k=>['requestId','stage','elapsedMs','category'].includes(k))));
 assert.equal((await p.run(id,null,()=>assert.fail())).diagnostic.category,'cancelled');
 const t=deferred();const timed=p.run(null,null,()=>t.promise);c.advance(PANEL_MS);t.resolve({late:true});
 assert.equal((await timed).diagnostic.category,'timeout');
});
test('host cancellation propagated, no work after pre-aborted request',async()=>{
 const c=clock(),p=new PanelInteraction({...c,log:()=>{}}),outer=new AbortController();
 const d=deferred();let seen;
 const promise=p.run(id,outer.signal,s=>{seen=s;return d.promise});
 outer.abort();assert.ok(seen.aborted);d.resolve({late:true});
 assert.equal((await promise).diagnostic.category,'cancelled');
 assert.equal((await p.run(id2,outer.signal,()=>assert.fail())).diagnostic.category,'cancelled');
});
test('mock host ignores cancellation: client rejects late result, retries, and independently times out',async()=>{
 const c=clock(),d=deferred(),calls=[];let next=id;
 const p=new PanelClientRequest((name,args,opts)=>{
   calls.push({name,args,opts});
   if(name==='panel_cancel_request'||name==='panel_request_state')return Promise.resolve({});
   return d.promise;
 },{...c,id:()=>next});
 const result=p.run('panel_list',{});
 await assert.rejects(p.run('panel_list',{}),/busy/);
 p.cancel();await assert.rejects(result,/cancelled/);assert.equal(p.current,null);
 d.resolve({structuredContent:{conversations:['late']}});
 assert.equal(calls.filter(x=>x.name==='panel_cancel_request').length,1);
 const never=deferred();p.call=()=>never.promise;next=id2;
 const timed=p.run('panel_list',{});c.advance(CLIENT_MS);await assert.rejects(timed,/timeout/);
 assert.equal(p.current,null);assert.equal(c.timers.size,0);
 p.call=async()=>({structuredContent:{conversations:[],selection:null}});
 assert.deepEqual(await p.run('panel_list',{}),{conversations:[],selection:null});
});
test('real child callback cleanup, invalid output, cancel/timeout never consumes result',async()=>{
 const node=process.execPath;
 assert.deepEqual(await runPromptProcess(node,['-e','console.log(JSON.stringify({decision:"view"}))'],'{}'),{decision:'view'});
 await assert.rejects(runPromptProcess(node,['-e','console.log("not json")'],'{}'),/invalid_response/);
 await assert.rejects(runPromptProcess(node,['-e','process.exit(2)'],'{}'),/cancelled/);
 await assert.rejects(runPromptProcess(node,['-e','process.exit(3)'],'{}'),/invisible/);
 await assert.rejects(runPromptProcess(node,['-e','process.exit(4)'],'{}'),/timeout/);
 await assert.rejects(runPromptProcess(node+'-nonexistent',['-e',''],'{}'),/launch/);
 const c=new AbortController();
 const promise=runPromptProcess(node,['-e','setTimeout(()=>console.log(JSON.stringify({decision:"view"})),5000)'],'{}',{signal:c.signal,progress:s=>{if(s==='child_started')c.abort()}});
 await assert.rejects(promise,/cancelled/);
 await assert.rejects(runPromptProcess(node,['-e','setTimeout(()=>{},5000)'],'{}',{timeout:50}),/timeout/);
});
