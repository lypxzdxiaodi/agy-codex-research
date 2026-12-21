// Run inside the assembled package with installed official SDK dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { SessionPolicy } from './session-policy.mjs';
import { WorkspaceReservations } from './workspace-reservations.mjs';
const uri = 'ui://agy-research/control.html';
const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
test('assembled offline panel MCP tool/resource contract, local presenter fixture and exact mode update', async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-panel-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const cwd = path.join(base, 'workspace'); fs.mkdirSync(cwd);
  // The real bridge forwards the canonical reserved cwd. On macOS the temp
  // directory can use /var while realpath returns /private/var.
  const canonicalCwd = fs.realpathSync.native(cwd);
  const policy = new SessionPolicy(path.join(base, 'state'));
  const oldId=randomUUID(),brain=path.join(base,'brain');
  fs.mkdirSync(path.join(base,'annotations'));
  for(const id of [oldId,a])fs.writeFileSync(path.join(base,'annotations',id+'.pbtxt'),'title:"private label"');
  const logs=path.join(brain,oldId,'.system_generated','logs');
  fs.mkdirSync(logs,{recursive:true});
  fs.writeFileSync(path.join(logs,'transcript.jsonl'),JSON.stringify({
    type:'USER_INPUT',source:'USER_EXPLICIT',status:'DONE',content:'private fixture opening'
  })+'\n');
  policy.observe(a,cwd); policy.observe(b,cwd);
  const here = new URL('.', import.meta.url);
  const module = f => JSON.stringify(new URL(f,here).href);
  const script = [
    'import {readFileSync} from "node:fs";',
    'import {StdioServerTransport} from "@modelcontextprotocol/sdk/server/stdio.js";',
    'import {SessionPolicy} from ' + module('session-policy.mjs') + ';',
    'import {WorkspaceReservations} from ' + module('workspace-reservations.mjs') + ';',
    'import {Store} from ' + module('store.mjs') + ';',
    'import {createPanelServer} from ' + module('panel-mcp.mjs') + ';',
    'import {StoredThreadRecovery} from ' + module('stored-thread-recovery.mjs') + ';',
    'const policy=new SessionPolicy(' + JSON.stringify(policy.base) + ','+JSON.stringify(brain)+');',
    'const presenter=async (p,signal)=>{if(p.kind==="panel-mode"&&p.conversationId==="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"){await new Promise(resolve=>{if(signal.aborted)resolve();else signal.addEventListener("abort",resolve,{once:true});});return {decision:"change-mode"};}return {decision:p.kind==="panel-access"?"view":p.kind==="panel-models"?"view-models":p.kind==="panel-model-preference"?(p.requestedModel==="denied"?"cancel":"change-model-preference"):p.kind==="panel-thread-status"?"view-thread-status":p.kind==="governance-opt-in"?"change-governance":p.kind==="governance-list"?"view-tasks":p.kind==="governance-plan"?"register-task":p.kind==="governance-detail"?"view-task-detail":p.kind==="governance-link"?"link-task":p.kind==="governance-approve-task"?"approve-task-scope":p.kind==="governance-revise"?"revise-task-scope":p.kind==="governance-accept-task"?"accept-task-result":p.kind==="governance-orphan-cancel"?"cancel-orphan":p.kind==="governance-archive"?"archive-task":"change-mode"};};',
    'const catalogReader=async()=>[{model:"fixture-model",name:"Fixture",efforts:["fixture-effort"],defaultEffort:"fixture-effort"}];',
    'const html=readFileSync(new URL(' + module('panel.html') + '),"utf8");',
    'const store=new Store(' + JSON.stringify(path.join(base,'tasks')) + ');',
    'const reservations=new WorkspaceReservations(policy,store);',
    'const statusReader=scope=>new StoredThreadRecovery(policy,reservations,async(method,params)=>{if(method==="thread/read")return {thread:{id:params.threadId,cwd:' + JSON.stringify(canonicalCwd) + ',status:{type:"idle"},secret:"not projected"}};if(method==="thread/turns/list")return {data:[{id:"fixture-turn",status:"completed",items:["not projected"]}]};throw Error("unexpected");}).inspect(scope);',
    'await createPanelServer({policy,reservations,presenter,html,catalogReader,statusReader,store,directClicks:true,usageReader:()=>({threads:1}),limits:async()=>({codex:null})}).connect(new StdioServerTransport());'
  ].join('\n');
  const client = new Client({name:'panel-fixture',version:'1.0.0'});
  const transport = new StdioClientTransport({command:process.execPath,args:['--input-type=module','-e',script],
    cwd:fileURLToPath(new URL('../',here)),stderr:'pipe'});
  t.after(async()=>{ await client.close(); });
  await client.connect(transport);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map(x=>x.name).sort(), ['panel_accept_task','panel_approve_task','panel_archive_task','panel_cancel_orphan','panel_cancel_request','panel_delivery','panel_history','panel_link_task','panel_list','panel_models','panel_open','panel_plan_task','panel_prepare','panel_recovery','panel_request_state','panel_revise_task','panel_set_governance','panel_set_mode','panel_set_model','panel_task_detail','panel_tasks','panel_thread_status','panel_usage']);
  const open=tools.find(x=>x.name==='panel_open');
  assert.equal(open._meta.ui.resourceUri,uri);
  assert.equal(open._meta['com.google.antigravity/ui'].entrypoints[0].type,'aux_pane');
  assert.equal(open._meta['com.google.antigravity/ui'].entrypoints[1].type,'global');
  for(const name of ['panel_accept_task','panel_approve_task','panel_archive_task','panel_cancel_orphan','panel_cancel_request','panel_delivery','panel_history','panel_link_task','panel_list','panel_models','panel_plan_task','panel_prepare','panel_recovery','panel_request_state','panel_revise_task','panel_set_governance','panel_set_mode','panel_set_model','panel_task_detail','panel_tasks','panel_thread_status','panel_usage']) assert.deepEqual(tools.find(x=>x.name===name)._meta.ui.visibility,['app']);
  assert.ok((await client.listResources()).resources.some(x=>x.uri===uri));
  const resource = (await client.readResource({uri})).contents[0];
  assert.equal(resource.mimeType,'text/html;profile=mcp-app');
  assert.match(resource.text,/Gemini \/ Codex/);
  assert.match(resource.text,/<script>/);
  assert.ok(!resource.text.includes('<!--PANEL_SCRIPT-->'));
  assert.ok(!/<script[^>]+src=/i.test(resource.text));
  assert.match(resource.text,/id="save-model" disabled/);
  assert.match(resource.text,/id="effort" disabled/);
  assert.match(resource.text,/id="governance-on" disabled/);
  assert.match(resource.text,/id="governance-off" disabled/);
  const opening=await client.callTool({name:'panel_open',arguments:{}});
  const clickKey=resource.text.match(/id="click-key" value="([a-f0-9-]+)"/)[1];
  assert.equal((await client.callTool({name:'panel_history',arguments:{clickKey:randomUUID()}})).isError,true);
  assert.equal((await client.callTool({name:'panel_history',arguments:{}})).isError,true);
  const history=await client.callTool({name:'panel_history',arguments:{clickKey}});
  const entry=history.structuredContent.items[0];
  assert.equal(entry.conversationId,oldId);
  assert.equal(history._meta.titles[oldId],'private label');
  const readUsage=(id,scope,view=history._meta.usageView)=>client.callTool({name:'panel_usage',arguments:{view,conversationId:id,scope}});
  assert.equal((await readUsage(oldId,'session'))._meta.snapshot.threads,1);
  assert.equal((await readUsage(oldId,'activity'))._meta.snapshot.active,false);
  const delivery={conversationId:oldId,clickKey,view:history._meta.usageView,previous:'economy',revision:0,action:'background'};
  assert.equal((await client.callTool({name:'panel_delivery',arguments:delivery})).isError,true);
  assert.equal((await client.callTool({name:'panel_delivery',arguments:{...delivery,clickKey:randomUUID()}})).isError,true);
  assert.equal((await readUsage(oldId,'limits'))._meta.snapshot.codex,null);
  assert.equal((await readUsage(a,'session')).isError,true);
  assert.equal((await readUsage(oldId,'session',randomUUID())).isError,true);
  assert.doesNotMatch(JSON.stringify(history.structuredContent),/usageView/);
  assert.equal(history._meta.openings[entry.key],undefined);
  assert.equal(entry.mode,'native');
  assert.doesNotMatch(JSON.stringify(history.structuredContent),/private fixture|private label/);
  const profile={key:entry.key,clickKey,model:'fixture-model',effort:'fixture-effort'};
  const preview=await client.callTool({name:'panel_prepare',arguments:{...profile,action:'preview'}});
  assert.match(preview._meta.excerpts,/private fixture/);
  assert.doesNotMatch(JSON.stringify(preview.structuredContent),/private fixture/);
  const prepared=await client.callTool({name:'panel_prepare',arguments:{
    ...profile,action:'handoff',previewId:preview.structuredContent.previewId
  }});
  assert.equal(prepared.structuredContent.status,'pending');
  assert.equal(policy.read(oldId).observed,false);
  assert.doesNotMatch(JSON.stringify(prepared),/private fixture/);
  assert.ok(!opening.structuredContent);
  assert.ok(!JSON.stringify(opening).includes(a));
  const models=await client.callTool({name:'panel_models',arguments:{}});
  assert.deepEqual(models.structuredContent.models,[{model:'fixture-model',name:'Fixture',efforts:['fixture-effort'],defaultEffort:'fixture-effort'}]);
  const forged=await client.callTool({name:'panel_models',arguments:{approved:true}});
  assert.equal(forged.isError,true);
  const list=await client.callTool({name:'panel_list',arguments:{}});
  assert.equal(list._meta.titles[a],'private label');
  assert.doesNotMatch(JSON.stringify(list.structuredContent),/private label/);
  assert.equal(list.structuredContent.selection,null);
  assert.deepEqual(list.structuredContent.conversations.map(x=>x.conversationId),[a,b]);
  const requestId=randomUUID();
  const pending=client.callTool({name:'panel_set_mode',arguments:{conversationId:b,mode:'hybrid',revision:0,requestId}});
  let state;
  for(let i=0;i<50;i++){
    state=(await client.callTool({name:'panel_request_state',arguments:{requestId}})).structuredContent.stage;
    if(state==='received')break;
    await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(state,'received');
  const busy=await client.callTool({name:'panel_list',arguments:{requestId:randomUUID()}});
  assert.equal(busy.structuredContent.diagnostic.category,'busy');
  assert.equal((await client.callTool({name:'panel_cancel_request',arguments:{requestId}})).structuredContent.stage,'cancelling');
  const cancelledRequest=await pending;
  assert.equal(cancelledRequest.isError,true);
  assert.equal(cancelledRequest.structuredContent.diagnostic.category,'cancelled');
  assert.equal(policy.read(b).revision,0);
  assert.equal((await client.callTool({name:'panel_request_state',arguments:{requestId}})).structuredContent.stage,'not_pending');
  assert.equal((await client.callTool({name:'panel_list',arguments:{requestId:randomUUID()}})).structuredContent.selection,null);
  const bad=await client.callTool({name:'panel_set_mode',arguments:{conversationId:a,mode:'hybrid',revision:0,approved:true}});
  assert.equal(bad.isError,true); assert.equal(policy.read(a).mode,'native');
  const changed=await client.callTool({name:'panel_set_mode',arguments:{conversationId:a,mode:'hybrid',revision:0}});
  assert.equal(changed.structuredContent.mode,'hybrid');
  const localView=await client.callTool({name:'panel_list',arguments:{clickKey}});
  const saveDelivery={...delivery,conversationId:a,view:localView._meta.usageView,revision:policy.read(a).revision};
  const change=()=>client.callTool({name:'panel_delivery',arguments:saveDelivery});
  assert.equal((await change())._meta.delivery,'background');
  assert.equal(policy.read(a).delivery,'background');
  assert.equal((await change()).isError,true);
  assert.equal((await readUsage(a,'session',localView._meta.usageView))._meta.snapshot.delivery,'background');
  assert.equal(policy.read(a).mode,'hybrid'); assert.equal(policy.read(b).mode,'native');
  const stale=await client.callTool({name:'panel_set_mode',arguments:{conversationId:a,mode:'native',revision:0}});
  assert.equal(stale.isError,true); assert.equal(policy.read(a).mode,'hybrid');
  assert.equal(list.structuredContent.conversations[0].modelPreference,null);
  const pair={conversationId:a,revision:1,model:'fixture-model',effort:'fixture-effort'};
  for(const args of [{...pair,approved:true},{...pair,revision:0},{...pair,model:'denied'},{...pair,effort:'unavailable'}]) {
    const denied=await client.callTool({name:'panel_set_model',arguments:args});
    assert.equal(denied.isError,true); assert.equal(policy.read(a).modelPreference,undefined);
  }
  const saved=await client.callTool({name:'panel_set_model',arguments:pair});
  assert.equal(saved.isError,undefined);
  assert.equal(saved.structuredContent.revision,2);
  const auto=args=>client.callTool({name:'panel_delivery',arguments:{...saveDelivery,revision:2,previous:'background',action:'auto',settings:{wakes:1,stages:2,retries:0,chars:400,checkpoints:true},...args}});
  assert.equal((await auto({})).isError,true);
  fs.writeFileSync(path.join(policy.base,'relay-heartbeat'),String(Date.now()));
  const flow=(await auto({}))._meta.flow;
  assert.equal(flow.used,0);
  assert.equal((await auto({action:'pause',previous:'auto',flowKey:randomUUID()})).isError,true);
  assert.equal((await auto({action:'pause',previous:'auto',flowKey:flow.key}))._meta.flow.paused,true);
  assert.equal((await auto({action:'economy',previous:'auto',flowKey:flow.key}))._meta.delivery,'economy');
  assert.deepEqual(saved.structuredContent.modelPreference,{model:pair.model,effort:pair.effort});
  assert.deepEqual(new SessionPolicy(policy.base).read(a).modelPreference,saved.structuredContent.modelPreference);
  assert.equal(policy.read(b).modelPreference,undefined);
  const refreshed=await client.callTool({name:'panel_list',arguments:{}});
  assert.equal(refreshed.structuredContent.selection,null);
  assert.deepEqual(refreshed.structuredContent.conversations[0].modelPreference,saved.structuredContent.modelPreference);
  assert.equal(refreshed.structuredContent.conversations[1].modelPreference,null);
  assert.equal((await client.callTool({name:'panel_set_model',arguments:pair})).isError,true);
  const reservations = new WorkspaceReservations(policy);
  const checkWorkspace=options=>client.callTool({name:'panel_recovery',arguments:{view:localView._meta.usageView,conversationId:a,...options}});
  assert.equal((await checkWorkspace({}))._meta.recovery.state,'free');
  assert.equal((await checkWorkspace({view:randomUUID()})).isError,true);
  const interrupted=reservations.reserve({conversationId:a,revision:2,cwd});
  const generation=randomUUID();
  reservations.bindThread(interrupted.id,'previous');
  reservations.bindProcessGeneration(interrupted.id,'previous',generation);
  reservations.bindTurn(interrupted.id,'previous','fixture-turn');
  reservations.recordProcessExit(interrupted.id,'previous',generation);
  const {ticket}= (await checkWorkspace({}))._meta.recovery;
  assert.ok(ticket);
  for(const wrong of [{ticket,clickKey},{ticket,writersStopped:true},{ticket,writersStopped:true,clickKey:randomUUID()}])
    assert.equal((await checkWorkspace(wrong)).isError,true);
  const confirm={ticket,writersStopped:true,clickKey};
  assert.equal((await checkWorkspace(confirm))._meta.recovery.state,'settled');
  assert.equal((await checkWorkspace(confirm)).isError,true);
  const r = reservations.reserve({conversationId:a,revision:2,cwd});
  assert.equal(r.workspace.cwd,canonicalCwd);
  reservations.bindThread(r.id,'fixture-thread');
  reservations.bindTurn(r.id,'fixture-thread','fixture-turn');
  const scope = {conversationId:a,revision:2,threadId:'fixture-thread'};
  for (const args of [{...scope,approved:true},{...scope,revision:1},{...scope,conversationId:b,revision:0}]) {
    assert.equal((await client.callTool({name:'panel_thread_status',arguments:args})).isError,true);
  }
  const report = await client.callTool({name:'panel_thread_status',arguments:scope});
  assert.ok(!report.isError, JSON.stringify(report));
  assert.deepEqual(report.structuredContent,{...scope,turnId:'fixture-turn',reservationState:'active',observation:'exact_terminal_observed',observedTerminalStatus:'completed',liveStatus:'unknown'});
  assert.ok(!JSON.stringify(report).includes('not projected'));
  assert.equal(reservations.read().active[0].id,r.id);
  policy.setMode(a,'native',2);
  assert.ok(!(await client.callTool({name:'panel_thread_status',arguments:{...scope,revision:3}})).isError);
  assert.equal(reservations.read().active[0].id,r.id);
  assert.equal(list.structuredContent.conversations[0].governanceEnabled,false);
  const toggle={conversationId:a,policyRevision:3,enabled:true};
  for(const args of [{...toggle,approved:true},{...toggle,policyRevision:2},{...toggle,conversationId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc'}]) {
    assert.equal((await client.callTool({name:'panel_set_governance',arguments:args})).isError,true);
    assert.notEqual(policy.read(a).governanceEnabled,true);
  }
  const on=await client.callTool({name:'panel_set_governance',arguments:toggle});
  assert.deepEqual(on.structuredContent,{conversationId:a,policyRevision:4,enabled:true,mode:'native'});
  assert.equal(policy.read(b).governanceEnabled,undefined);
  assert.equal(reservations.read().active[0].id,r.id);
  const snapshot=await client.callTool({name:'panel_list',arguments:{}});
  assert.equal(snapshot.structuredContent.conversations[0].governanceEnabled,true);
  assert.equal(snapshot.structuredContent.conversations[1].governanceEnabled,false);
  const listScope={conversationId:a,policyRevision:4};
  const tasks=await client.callTool({name:'panel_tasks',arguments:listScope});
  assert.deepEqual(tasks.structuredContent.tasks,[]);
  const plan={...listScope,sequence:tasks.structuredContent.sequence,lane:'main',mode:'write',dependsOn:[],goal:'Fixture',scope:'One file',checks:'Unit test',outOfScope:'Other files',allowedOperations:'Edit one file',stopConditions:'Failure'};
  const created=await client.callTool({name:'panel_plan_task',arguments:plan});
  assert.deepEqual(created.structuredContent,{...listScope,taskId:1,taskRevision:1,linkCount:0,status:'planned'});
  assert.equal((await client.callTool({name:'panel_plan_task',arguments:plan})).isError,true);
  assert.equal((await client.callTool({name:'panel_tasks',arguments:{...listScope,approved:true}})).isError,true);
  const listed=await client.callTool({name:'panel_tasks',arguments:listScope});
  assert.equal(listed.structuredContent.tasks[0].status,'planned');
  assert.equal(listed.structuredContent.tasks[0].approvedForSelected,false);
  assert.equal(reservations.read().active[0].id,r.id);
  const taskScope={...listScope,taskId:1,taskRevision:1,linkCount:0};
  const full=await client.callTool({name:'panel_task_detail',arguments:taskScope});
  assert.equal(full.structuredContent.intake.allowedOperations,'Edit one file');
  assert.equal(full.structuredContent.link,null);
  assert.equal((await client.callTool({name:'panel_task_detail',arguments:{...taskScope,approved:true}})).isError,true);
  const linkArgs={...taskScope,threadId:'fixture-thread',checkpoint:'start',evidence:'no checks',remaining:'approval'};
  assert.equal((await client.callTool({name:'panel_link_task',arguments:linkArgs})).isError,true);
  reservations.settle(r.id,'fixture-thread','fixture-turn','completed');
  const linked=await client.callTool({name:'panel_link_task',arguments:linkArgs});
  assert.equal(linked.structuredContent.linkCount,1);
  assert.equal((await client.callTool({name:'panel_approve_task',arguments:taskScope})).isError,true);
  const linkedScope={...taskScope,linkCount:1};
  assert.equal((await client.callTool({name:'panel_approve_task',arguments:{...linkedScope,approved:true}})).isError,true);
  const approved=await client.callTool({name:'panel_approve_task',arguments:linkedScope});
  assert.equal(approved.structuredContent.approval.source,'local-confirmed-governance');
  const privateView=await client.callTool({name:'panel_task_detail',arguments:{...linkedScope,conversationId:b,policyRevision:0}});
  assert.equal(privateView.structuredContent.association,'other');assert.equal(privateView.structuredContent.link,null);
  assert.ok(!JSON.stringify(privateView).includes('fixture-thread'));
  assert.equal(reservations.read().active.length,0);
  const revised=await client.callTool({name:'panel_revise_task',arguments:{...linkedScope,dependsOn:[],goal:'Revised',scope:'One file',checks:'Unit test',outOfScope:'Other files',allowedOperations:'Edit one file',stopConditions:'Failure',reason:'Clarified goal'}});
  assert.equal(revised.structuredContent.taskRevision,2);
  const revisedScope={...linkedScope,taskRevision:2};
  assert.equal((await client.callTool({name:'panel_approve_task',arguments:revisedScope})).isError,true);
  const relink=await client.callTool({name:'panel_link_task',arguments:{...revisedScope,threadId:'fixture-thread',checkpoint:'revised',evidence:'no checks',remaining:'approval'}});
  assert.equal(relink.structuredContent.linkCount,2);
  const selected={taskId:1,taskRevision:2,linkCount:2};
  assert.ok(!(await client.callTool({name:'panel_approve_task',arguments:{...listScope,...selected}})).isError);
  policy.setMode(a,'hybrid',4);
  const {Store}=await import('./store.mjs');
  const taskStore=new Store(path.join(base,'tasks')),governed=new WorkspaceReservations(policy,taskStore);
  const run=governed.reserve({conversationId:a,revision:5,cwd,threadId:'fixture-thread',taskSelection:selected,sandbox:'workspace-write'});
  // Reused thread is already bound at admission; bindThread is for a fresh thread only.
  assert.equal(run.threadId,'fixture-thread');governed.bindTurn(run.id,'fixture-thread','governed-turn');
  const runtimeScope={conversationId:a,policyRevision:5,...selected,reservationId:run.id};
  const acceptance={...runtimeScope,threadId:'fixture-thread',turnId:'governed-turn',evaluation:'Personally verified fixture checks'};
  assert.equal((await client.callTool({name:'panel_accept_task',arguments:acceptance})).isError,true);
  assert.equal((await client.callTool({name:'panel_cancel_orphan',arguments:runtimeScope})).isError,true);
  governed.settle(run.id,'fixture-thread','governed-turn','completed');
  policy.setMode(a,'native',5);
  const off=await client.callTool({name:'panel_set_governance',arguments:{...toggle,policyRevision:6,enabled:false}});
  assert.deepEqual(off.structuredContent,{conversationId:a,policyRevision:7,enabled:false,mode:'native'});
  const done=await client.callTool({name:'panel_accept_task',arguments:{...acceptance,policyRevision:7}});
  assert.equal(done.structuredContent.status,'accepted');
  assert.equal(taskStore.status(cwd).tasks[0].governance.acceptance.source,'local-confirmed-runtime-acceptance');
  assert.equal((await client.callTool({name:'panel_accept_task',arguments:{...acceptance,policyRevision:7}})).isError,true);
  assert.equal(reservations.read().active.length,0);
  const archived=await client.callTool({name:'panel_archive_task',arguments:{conversationId:a,policyRevision:7,...selected,summary:'Verified and complete'}});
  assert.equal(archived.structuredContent.archivedFrom,'accepted');
  assert.equal(taskStore.status(cwd).tasks[0].governance.acceptance.source,'local-confirmed-runtime-acceptance');
  // Exercise an orphan cancellation through the actual SDK after an injected
  // reservation persistence failure. No actual process or model is launched.
  const enabled=await client.callTool({name:'panel_set_governance',arguments:{...toggle,policyRevision:7}});
  assert.equal(enabled.structuredContent.policyRevision,8);
  const orphanScope={conversationId:a,policyRevision:8};
  const after=await client.callTool({name:'panel_tasks',arguments:orphanScope});
  const next=await client.callTool({name:'panel_plan_task',arguments:{...plan,...orphanScope,sequence:after.structuredContent.sequence,dependsOn:[1],goal:'Dependent'}});
  assert.equal(next.structuredContent.taskId,2);
  const orphanSelection={taskId:2,taskRevision:1,linkCount:0};
  const associated=await client.callTool({name:'panel_link_task',arguments:{...orphanScope,...orphanSelection,threadId:null,checkpoint:'planned',evidence:'no checks',remaining:'execution'}});
  assert.equal(associated.structuredContent.linkCount,1);
  const linkedOrphan={...orphanSelection,linkCount:1};
  assert.ok(!(await client.callTool({name:'panel_approve_task',arguments:{...orphanScope,...linkedOrphan}})).isError);
  policy.setMode(a,'hybrid',8);
  const original=governed.transaction.bind(governed);
  governed.transaction=fn=>{fn(governed.read());throw Error('fixture reservation persistence failure');};
  try {assert.throws(()=>governed.reserve({conversationId:a,revision:9,cwd,taskSelection:linkedOrphan,sandbox:'workspace-write'}),/fixture reservation persistence/);}
  finally {governed.transaction=original;}
  policy.setMode(a,'native',9);
  const disabled=await client.callTool({name:'panel_set_governance',arguments:{...toggle,policyRevision:10,enabled:false}});
  assert.equal(disabled.structuredContent.policyRevision,11);
  const currentOrphan={conversationId:a,policyRevision:11,...linkedOrphan};
  const detail=await client.callTool({name:'panel_task_detail',arguments:currentOrphan});
  assert.equal(detail.structuredContent.status,'dispatching');
  const orphanId=detail.structuredContent.runtime.reservationId;
  assert.equal((await client.callTool({name:'panel_cancel_orphan',arguments:{...currentOrphan,reservationId:orphanId,approved:true}})).isError,true);
  const cancellation=await client.callTool({name:'panel_cancel_orphan',arguments:{...currentOrphan,reservationId:orphanId}});
  assert.equal(cancellation.structuredContent.status,'cancelled');
  const cancelled=taskStore.status(cwd).tasks[1];
  assert.equal(cancelled.governance.runtime.terminal,undefined);
  assert.equal(cancelled.governance.acceptance,null);
  assert.equal((await client.callTool({name:'panel_cancel_orphan',arguments:{...currentOrphan,reservationId:orphanId}})).isError,true);
  const archivedOrphan=await client.callTool({name:'panel_archive_task',arguments:{...currentOrphan,summary:'Cancelled; no terminal evidence'}});
  assert.equal(archivedOrphan.structuredContent.archivedFrom,'cancelled');
  assert.equal(taskStore.status(cwd).tasks[1].governance.acceptance,null);
  assert.equal(reservations.read().active.length,0);
});
test('configured production panel entry opens without disclosing sessions; headless POSIX refuses listing', {skip:process.platform==='win32'},async t=>{
  const config=JSON.parse(fs.readFileSync(new URL('../mcp_config.json',import.meta.url),'utf8')).mcpServers.panel;
  const root=fileURLToPath(new URL('../',import.meta.url));
  const client=new Client({name:'panel-config-fixture',version:'1.0.0'});
  const transport=new StdioClientTransport({command:process.execPath,args:config.args.map(x=>x.replace('${PLUGIN_ROOT}',root)),cwd:root,stderr:'pipe'});
  t.after(async()=>{await client.close();});
  await client.connect(transport);
  assert.ok(!(await client.callTool({name:'panel_open',arguments:{}})).isError);
  const list=await client.callTool({name:'panel_list',arguments:{}});
  assert.equal(list.isError,true); assert.deepEqual(Object.keys(list.structuredContent),['diagnostic']); assert.ok(['denied','launch'].includes(list.structuredContent.diagnostic.category)); assert.match(list.structuredContent.diagnostic.requestId,/^[a-f0-9-]{36}$/);
  const models=await client.callTool({name:'panel_models',arguments:{}});
  assert.equal(models.isError,true); assert.deepEqual(Object.keys(models.structuredContent),['diagnostic']); assert.ok(['denied','launch'].includes(models.structuredContent.diagnostic.category)); assert.match(models.structuredContent.diagnostic.requestId,/^[a-f0-9-]{36}$/);
  const toggle=await client.callTool({name:'panel_set_governance',arguments:{conversationId:a,policyRevision:0,enabled:true}});
  assert.equal(toggle.isError,true); assert.deepEqual(Object.keys(toggle.structuredContent),['diagnostic']); assert.ok(['denied','launch'].includes(toggle.structuredContent.diagnostic.category)); assert.match(toggle.structuredContent.diagnostic.requestId,/^[a-f0-9-]{36}$/);
});
