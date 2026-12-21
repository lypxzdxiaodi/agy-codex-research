// Execute the actual panel module with a minimal deterministic DOM and mock MCP
// host. This tests event wiring, not browser rendering or Antigravity.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto,randomUUID} from 'node:crypto';
import {PanelClientRequest} from '../src/panel-client-request.mjs';
import * as selection from '../src/panel-selection.mjs';
import {CLIENT_MS} from '../src/interaction-budget.mjs';
import {words} from '../src/panel-words.mjs';
const html=fs.readFileSync(new URL('../src/panel-template.html',import.meta.url),'utf8');
const script=fs.readFileSync(new URL('../src/panel-view.mjs',import.meta.url),'utf8').replace(/\r\n/g,'\n').replace(/^import .*;\n/gm,'');
class Option {
 constructor(text,value){this.textContent=text;this.value=value;}
}
class Node {
 constructor(){this.value='';this.textContent='';this.children=[];this.listeners={};this.attributes={};this.disabled=false;}
 addEventListener(name,cb){this.listeners[name]=cb;}
 replaceChildren(...ch){this.children=ch;}
 append(ch){this.children.push(ch);}
 setAttribute(name,value){this.attributes[name]=value;}
 async fire(name){if(name==='click'&&this.disabled)return;return this.listeners[name]?.();}
}
const a={conversationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',cwd:'fixture-a',mode:'native',revision:0,governanceEnabled:false,modelPreference:null,ownedThreadIds:['thread-a'],reservation:null};
const b={...a,conversationId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',cwd:'fixture-b'};
const tick=()=>new Promise(r=>setImmediate(r));
async function fixture(clickKey){
 const elements=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(x=>[x[1],new Node()]));
  if(clickKey)elements['click-key']={value:clickKey};
 const calls=[],events={},windowEvents={};let host, responder;
 const document={documentElement:{},getElementById:id=>elements[id],querySelectorAll:()=>[],visibilityState:'visible',addEventListener:(n,cb)=>events[n]=cb};
 class App {
  constructor(){host=this}
  getHostContext(){return {locale:'zh-CN'}}
  async connect(){}
  callServerTool({name,arguments:args},opts){calls.push({name,args});return responder(name,args,opts);}
 }
 const states=[structuredClone(a),structuredClone(b)];
 responder=async(name,args)=>{
  if(name==='panel_list')return {structuredContent:{selection:null,conversations:structuredClone(states)}};
  if(name==='panel_models')return {structuredContent:{models:[{name:'Fixture',model:'fixture',efforts:['low']}]}}
  const state=states.find(s=>s.conversationId===args.conversationId);
  if(name==='panel_set_model'){state.modelPreference={model:args.model,effort:args.effort};state.revision++}
  if(name==='panel_set_mode'){state.mode=args.mode;state.revision++}
  return {structuredContent:structuredClone(state)};
 };
 vm.runInNewContext(script,{...selection,words,CLIENT_MS,PanelClientRequest,App,Option,document,window:{addEventListener:(n,cb)=>windowEvents[n]=cb},navigator:{language:'en'},performance,setTimeout,clearTimeout,setInterval,clearInterval,crypto:webcrypto,console});
 await tick();
 return {elements,calls,states,events,windowEvents,host,setResponder:r=>{responder=r}};
}
test('direct panel preview remains local to the view and is cleared on change',async()=>{
 const clickKey=randomUUID(),key=randomUUID(),previewId=randomUUID(),conversationId=a.conversationId;
 const {elements:e,calls,setResponder}=await fixture(clickKey);
 setResponder(async(name,args)=>{
   assert.equal(args.clickKey,clickKey);
   if(name==='panel_history')return {structuredContent:{items:[{key,conversationId,updated:1,pending:false}],models:[
     {name:'Fixture',model:'fixture',efforts:['low','high']}]}};
   if(args.action==='preview')return {structuredContent:{conversationId,previewId},_meta:{excerpts:'private draft'}};
   return {structuredContent:{conversationId,status:'pending'}};
 });
 await e.history.fire('click');
 e.sessions.value=key;await e.sessions.fire('change');
 e.model.value='fixture';await e.model.fire('change');
 e.effort.value='low';await e.effort.fire('change');
 await e.handoff.fire('click');assert.equal(e.excerpts.textContent,'private draft');
 e.effort.value='high';await e.effort.fire('change');
 assert.equal(e.excerpts.textContent,'');assert.equal(e['share-once'].disabled,true);
 await e.handoff.fire('click');await e['share-once'].fire('click');
 assert.equal(calls.at(-1).args.previewId,previewId);
 assert.doesNotMatch(JSON.stringify(calls),/private draft/);assert.equal(e.excerpts.textContent,'');
});
test('search and inspect a named chat in either list without saving or dispatching',async()=>{
 const {elements:e,states,calls,setResponder}=await fixture();
 const key=randomUUID(),modelPreference={model:'demo',effort:'low'};
 const titles={[a.conversationId]:'实验设计',[b.conversationId]:'重命名'};
 Object.assign(states[1],{mode:'hybrid',applied:true,modelPreference});
 setResponder(async name=>({_meta:{titles},structuredContent:name==='panel_history'?
   {items:states.map((s,i)=>({...s,key:i?key:randomUUID(),updated:1,pending:!i}))}:
   {selection:null,conversations:states}}));
 for(const [button,id] of [['history',key],['refresh',b.conversationId]]){
   await e[button].fire('click');
   assert.equal(e.sessions.value,'');
   if(button==='history')assert.match(e.sessions.children[1].textContent,/待生效/);
   e['session-filter'].value='重命名';await e['session-filter'].fire('input');
   assert.equal(e.sessions.children.length,2);
   assert.match(e.sessions.children[1].textContent,/协作已开启.*重命名/);
   e.sessions.value=id;await e.sessions.fire('change');
   assert.match(e['session-state'].textContent,/重命名.*demo \/ low.*配置已应用/);
 }
 assert.deepEqual(calls.map(x=>x.name),['panel_history','panel_list']);
});
test('usage refresh follows exact selection and ignores late replies after a switch',async()=>{
 const {elements:e,states,setResponder,windowEvents}=await fixture();
 let late,count=0;
 const make=n=>({threads:1,status:'completed',at:Date.now(),...Object.fromEntries(['gemini','codex'].map(k=>[k,{
   session:{input:n,cached:3,output:1,requests:1},today:{input:5,cached:0,output:1},trend:[0,0,0,0,0,0,1]
 }]))});
 setResponder(async(name,args)=>{
   if(name==='panel_list')return {structuredContent:{selection:null,conversations:states},_meta:{usageView:randomUUID()}};
   if(name==='panel_recovery')return {_meta:{recovery:{state:'free'}}};
   if(args.scope==='limits')return {_meta:{snapshot:{codex:{windows:[{minutes:10080,used:82}]}}}};
   if(args.conversationId===a.conversationId)return new Promise(resolve=>late=()=>resolve({_meta:{snapshot:make(999)}}));
   return {_meta:{snapshot:make(100+(count++))}};
 });
 await e.refresh.fire('click');
 e.sessions.value=a.conversationId;await e.sessions.fire('change');
 e.sessions.value=b.conversationId;await e.sessions.fire('change');await tick();
 late();await tick();
 assert.equal(e['g-in'].textContent,'100');assert.equal(e['c-bar'].value,82);
 assert.match(e.diagnosis.textContent,/没有冲突/);
 assert.match(e['usage-status'].textContent,/上次执行完成/);
 await e.refresh.fire('click');await tick();
 assert.equal(e.sessions.value,b.conversationId);
 assert.equal(e['g-in'].textContent,'101');assert.match(e['usage-delta'].textContent,/\+1/);
 e['usage-period'].value='today';await e['usage-period'].fire('change');assert.equal(e['c-in'].textContent,'5');
 windowEvents.pagehide();assert.equal(e.usage.hidden,true);assert.equal(e['c-in'].textContent,'');
});
test('history picker requires explicit selection, profile and action, then clears the snapshot',async()=>{
 const {elements:e,calls,setResponder}=await fixture();
 const key=randomUUID();
 setResponder(async name=>name==='panel_history'?{structuredContent:{
   items:[{key,conversationId:a.conversationId,updated:1,pending:false}],
   models:[{model:'fixture',name:'Fixture',efforts:['low']}]
 },_meta:{openings:{[key]:'开头'}}}:{structuredContent:{conversationId:a.conversationId,status:'pending'}});
 await e.history.fire('click');
 assert.match(e.sessions.children[1].textContent,/开头/);
 assert.equal(e.sessions.value,'');assert.equal(e.handoff.disabled,true);
 e.sessions.value=key;await e.sessions.fire('change');
 assert.equal(e.model.disabled,false);assert.equal(e.hybrid.disabled,true);
 e.model.value='fixture';await e.model.fire('change');
 e.effort.value='low';await e.effort.fire('change');
 await e.handoff.fire('click');
 assert.equal(calls[1].name,'panel_prepare');assert.equal(calls[1].args.key,key);
 assert.equal(calls[1].args.action,'handoff');
 assert.equal(e.sessions.value,'');assert.match(e.notice.textContent,/待生效/);
});
test('actual panel wiring: connect without sensitive requests; choose A, configure, preserve selection and native B',async()=>{
 const {elements:e,calls,states}=await fixture();
 assert.equal(calls.length,0);
 assert.equal(e.models.disabled,false);
 assert.match(e.connection.textContent,/已连接/);
 await e.refresh.fire('click');
 assert.equal(e.sessions.value,'');assert.equal(e.sessions.children.length,3);
 assert.equal(e.hybrid.disabled,true);
 e['session-filter'].value='fixture-a';await e['session-filter'].fire('input');
 assert.equal(e.sessions.children.length,2);assert.equal(e.sessions.value,'');
 e.sessions.value=a.conversationId;await e.sessions.fire('change');
 await e.models.fire('click');
 assert.equal(e.model.value,'');assert.equal(e.effort.value,'');
 e.model.value='fixture';await e.model.fire('change');e.effort.value='low';await e.effort.fire('change');
 await e['save-model'].fire('click');
 assert.equal(e.sessions.value,a.conversationId);assert.equal(e.model.value,'fixture');assert.equal(e.effort.value,'low');
 assert.equal(e['owned-thread'].disabled,true);assert.match(e['runtime-summary'].textContent,/待刷新/);
 await e.hybrid.fire('click');assert.equal(states[0].mode,'hybrid');assert.equal(states[1].mode,'native');assert.equal(e.sessions.value,a.conversationId);
 await e.native.fire('click');assert.equal(states[0].mode,'native');
 assert.equal(calls.filter(x=>x.name==='panel_list').length,1);
});
test('combined load keeps model picker available after hybrid and catalog cancellation',async()=>{
 const {elements:e,calls,states,setResponder}=await fixture();
 setResponder(async(name,args)=>{
   if(name==='panel_list'){
     assert.equal(args.includeModels,true);
     return {structuredContent:{selection:null,conversations:structuredClone(states),models:[{name:'Demo',model:'demo',efforts:['low']}]}};
   }
   if(name==='panel_set_mode')return {structuredContent:{...states[0],mode:'hybrid',revision:1}};
   return {isError:true};
 });
 await e.refresh.fire('click');
 assert.equal(e.sessions.value,'');assert.equal(e.model.disabled,true);
 e.sessions.value=a.conversationId;await e.sessions.fire('change');
 await e.hybrid.fire('click');
 assert.equal(e.models.disabled,false);assert.equal(e.model.disabled,false);assert.equal(e.model.children.length,2);
 assert.deepEqual(calls.map(c=>c.name),['panel_list','panel_set_mode']);
 await e.models.fire('click');
 assert.equal(e.sessions.value,a.conversationId);assert.equal(e.model.disabled,false);
});
test('actual panel wiring: pending feedback, duplicates, explicit cancel, late reply, pagehide and retry',async()=>{
 const {elements:e,calls,windowEvents,setResponder}=await fixture();
 let resolve;
 setResponder((name,args)=>name==='panel_list'?new Promise(r=>resolve=r):Promise.resolve({structuredContent:{requestId:args.requestId,stage:'not_pending'}}));
 const pending=e.refresh.fire('click');await tick();
 assert.equal(e['cancel-request'].hidden,false);assert.match(e.notice.textContent,/等待本机确认/);
 await e.refresh.fire('click');assert.equal(calls.filter(x=>x.name==='panel_list').length,1);
 await e['cancel-request'].fire('click');await pending;
 assert.equal(e.refresh.disabled,false);assert.equal(e['cancel-request'].hidden,true);
 resolve({structuredContent:{selection:null,conversations:[a]}});
 await tick();assert.equal(e.sessions.value,'');assert.equal(e.sessions.children.length,1);
 const pending2=e.refresh.fire('click');await tick();windowEvents.pagehide();await pending2;
 assert.equal(e.refresh.disabled,false);
 setResponder(async()=>({structuredContent:{selection:null,conversations:[a]}}));
 await e.refresh.fire('click');assert.equal(e.sessions.children.length,2);assert.equal(e.sessions.value,'');
 assert.equal(calls.filter(x=>x.name==='panel_cancel_request').length,2);
});
