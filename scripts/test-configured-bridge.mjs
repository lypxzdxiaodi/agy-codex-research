// Run the exact assembled MCP config and hook subprocess, not a patched test entry.
// Offline fake AppServer only; never reads user state or opens a real dialog.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { SessionPolicy } from './session-policy.mjs';
import { WorkspaceReservations } from './workspace-reservations.mjs';
import { Store } from './store.mjs';
import { TaskSessionLinks } from './task-session-links.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('configured bridge and hook subprocess enforce native/hybrid and owned dispatch', {timeout: 90000}, async t => {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-configured-')));
  const cwd = path.join(base, 'work'); fs.mkdirSync(cwd);
  const state = path.join(base, 'state'), root = process.cwd();
  const taskHome = path.join(base, 'tasks');
  const policy = new SessionPolicy(state), store = new Store(taskHome), reservations = new WorkspaceReservations(policy, store);
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const cfg = JSON.parse(fs.readFileSync('mcp_config.json')).mcpServers.bridge;
  const hooks = JSON.parse(fs.readFileSync('hooks.json'))['research-session'];
  assert.equal(cfg.command, 'node');
  assert.deepEqual(cfg.args, ['${PLUGIN_ROOT}/server.mjs']);
  // Extend the temporary fake only: the production catalog requires the wire model field.
  const fake = path.join(base, 'configured-fake-codex.mjs');
  const fakeSource = fs.readFileSync('test/fake-codex.mjs', 'utf8');
  const anchor = "data: [{ id: 'fake-model', displayName: 'Fake'";
  assert.equal(fakeSource.split(anchor).length, 2);
  const echoAnchor = "if (text.startsWith('echo ')) {";
  assert.equal(fakeSource.split(echoAnchor).length, 2);
  fs.writeFileSync(fake, fakeSource.replace(anchor, "data: [{ id: 'fake-model', model: 'fake-model', displayName: 'Fake'")
    .replace(echoAnchor, "if (text.startsWith('AGY governed task:')) { const envelope = JSON.parse(text.slice(text.indexOf('\\n')+1)); message(threadId, turnId, JSON.stringify({text, sandbox: sandboxes.get(threadId)})); if (envelope.requestedWork === 'joint handoff execution') { notify('model/rerouted', {threadId, turnId: 'stale-turn', fromModel: 'fake-model', toModel: 'stale-model'}); notify('model/rerouted', {threadId, turnId, fromModel: 'fake-model', toModel: 'fixture-routed', reason: 'PRIVATE_ROUTE_REASON'}); } if (envelope.requestedWork === 'hold governed fixture') { turns.get(threadId).onSteer = () => complete(threadId, turnId); } else complete(threadId, turnId); } else " + echoAnchor), { mode: 0o755 });
  const env = {...process.env, ...cfg.env, AGY_RESEARCH_SESSION_HOME: state, AGY_RESEARCH_HOME: taskHome,
    CODEX_BIN: fake, CODEX_SANDBOX: 'workspace-write', CODEX_APPROVAL: 'on-request', CODEX_WAIT_SECONDS: '2', CODEX_RPC_TIMEOUT_MS: '5000'};
  const child = spawn(process.execPath, cfg.args.map(x=>x.replace('${PLUGIN_ROOT}',root)), {cwd:root,env});
  const pending = new Map(); let seq = 0;
  let stderr = ''; child.stderr.setEncoding('utf8'); child.stderr.on('data', s=>{stderr += s;});
  const exited = new Promise(resolve=>child.once('exit', resolve));
  child.on('exit',()=>{for(const p of pending.values())p.reject(Error('configured bridge exited'));pending.clear();});
  createInterface({input:child.stdout}).on('line',line=>{
    const reply=JSON.parse(line), p=pending.get(reply.id);
    if(p){pending.delete(reply.id);p.resolve(reply);}
  });
  t.after(async()=>{child.stdin.end(); child.kill(); await exited;fs.rmSync(base,{recursive:true,force:true});});
  const write = obj=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...obj})+'\n');
  const request=(method,params)=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});write({id,method,params});});
  const call=(name,args)=>request('tools/call',{name,arguments:args});
  const denied=r=>assert.ok(r.error||r.result?.isError,JSON.stringify(r));
  const ok=r=>{assert.ok(r.result&&!r.result.isError,JSON.stringify(r)+stderr);return JSON.parse(r.result.content[0].text);};
  const hook=(event, handler)=>{
    const args=handler.command.split(' '); assert.equal(args.shift(),'node');
    const r=spawnSync(process.execPath,args,{cwd:root,env,input:JSON.stringify(event),encoding:'utf8',timeout:10000});
    assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
  };
  const invoke=id=>hook({hookEventName:'PreInvocation',conversationId:id,cwd},hooks.PreInvocation[0]);
  const issue=(id,name,args,lazy=false)=>{
    const toolCall={id:'call-'+(++seq),name:lazy?'call_mcp_tool':'mcp_codex_bridge_'+name,
      args:lazy?{ServerName:'codex_bridge',ToolName:name,Arguments:args}:args};
    assert.match(toolCall.name,new RegExp('^(?:'+hooks.PreToolUse[0].matcher+')$'));
    return hook({hookEventName:'PreToolUse',conversationId:id,cwd,toolCall},hooks.PreToolUse[0].hooks[0]);
  };
  const args={cwd,prompt:'echo configured',wait_seconds:2};
  const init=await request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'configured-test',version:'1'}});
  assert.ok(init.result);write({method:'notifications/initialized'});
  const listed=await request('tools/list',{});
  const tools=Object.fromEntries(listed.result.tools.map(x=>[x.name,x]));
  assert.deepEqual(Object.keys(tools).sort(),['codex_interrupt','codex_models','codex_recover','codex_respond','codex_run','codex_status','codex_steer','codex_wait']);
  assert.deepEqual(tools.codex_respond.inputSchema.properties.decision.enum,['decline','cancel']);
  assert.deepEqual(tools.codex_run.inputSchema.properties.sandbox.enum,['read-only','workspace-write']);
  assert.deepEqual(tools.codex_run.inputSchema.properties.approval.enum,['untrusted','on-request']);
  assert.ok(tools.codex_status.inputSchema.required.includes('thread_ids'));
  assert.match(tools.codex_respond.description,/Never approve or answer/);
  assert.ok(!Object.hasOwn(tools.codex_run.inputSchema.properties,'model'));
  assert.ok(!Object.hasOwn(tools.codex_run.inputSchema.properties,'effort'));
  assert.ok(!Object.hasOwn(cfg.tools,'codex_review'));
  for(const name of ['codex_threads','codex_worktree','codex_compact','codex_review'])denied(await call(name,{}));
  assert.ok(listed.result.tools.every(x=>!JSON.stringify(x).includes('__agy_dispatch_receipt')));
  invoke(A); invoke(B);
  assert.equal(policy.read(A).mode,'native');
  assert.equal(issue(A,'codex_run',args).decision,'deny');
  denied(await call('codex_run',args));
  assert.equal(reservations.read().active.length,0);
  policy.setMode(A,'hybrid',0); invoke(A);
  const unset=issue(A,'codex_run',args); assert.equal(unset.decision,'allow');
  denied(await call('codex_run',{...args,...unset.overwrite}));
  assert.equal(reservations.read().active.length,0);
  assert.equal(reservations.read().owners.length,0);
  const profile={model:'fake-model',effort:'medium'};
  policy.setModelPreference(A,profile,policy.read(A).revision);
  invoke(A);
  for(const override of [{model:'fake-model'},{effort:'medium'},{model:null}]) {
    const raw={...args,...override}; const receipt=issue(A,'codex_run',raw);
    assert.equal(receipt.decision,'allow'); denied(await call('codex_run',{...raw,...receipt.overwrite}));
  }
  assert.equal(reservations.read().owners.length,0);
  const eager=issue(A,'codex_run',args); assert.equal(eager.decision,'allow');
  const authorized={...args,...eager.overwrite};
  const report=ok(await call('codex_run',authorized));
  assert.equal(report.status,'completed');
  assert.equal(report.delivery,'economy');
  assert.equal(report.recent_commands,undefined);
  assert.ok(policy.read(A).lastDispatchAt>0);
  const tid=report.thread_id;
  assert.ok(reservations.owned(A,tid));
  denied(await call('codex_run',authorized));
  policy.setMode(B,'hybrid',0);
  policy.setModelPreference(B,profile,policy.read(B).revision);
  const foreign=issue(B,'codex_run',{thread_id:tid,prompt:'denied'},true);
  assert.equal(foreign.decision,'allow');
  denied(await call('codex_run',foreign.overwrite.Arguments));
  policy.setMode(A,'native',policy.read(A).revision); invoke(A);
  assert.equal(issue(A,'codex_run',args,true).decision,'deny');
  const status=issue(A,'codex_status',{thread_ids:[tid]},true);
  assert.equal(status.decision,'allow');
  assert.equal(ok(await call('codex_status',status.overwrite.Arguments))[0].thread_id,tid);
  policy.setMode(A,'hybrid',policy.read(A).revision); invoke(A);
  policy.mutate(A,s=>({...s,delivery:'standard'}));
  const follow=issue(A,'codex_run',{thread_id:tid,prompt:'echo follow',wait_seconds:2},true);
  assert.equal(follow.decision,'allow');
  const continued=ok(await call('codex_run',follow.overwrite.Arguments));
  assert.ok(Array.isArray(continued.recent_commands));
  policy.mutate(A,s=>({...s,delivery:'economy'}));
  assert.equal(continued.thread_id,tid);assert.equal(continued.status,'completed');
  assert.equal(reservations.read().active.length,0);
  assert.equal(reservations.read().owners.length,1);

  // Actual configured SDK and bridge; only the local presenter and App Server
  // are fixtures. The latter echoes the received wire prompt and sandbox.
  assert.ok(tools.codex_run.inputSchema.properties.agy_task);
  const links = new TaskSessionLinks(policy,reservations,store,async p=>({decision:
    p.kind==='governance-opt-in'?'change-governance':p.kind==='governance-link'?'link-task':'approve-task-scope'}));
  const selector = {taskId:1,taskRevision:1,linkCount:1};
  const rev = ()=>policy.read(A).revision;
  const dispatch = async (input,lazy=false)=>{
    const decision=issue(A,'codex_run',input,lazy);
    assert.equal(decision.decision,'allow');
    return call('codex_run',lazy?decision.overwrite.Arguments:{...input,...decision.overwrite});
  };
  const taskScope={goal:'Implement fixture',scope:'model only',checks:'unit tests',
    outOfScope:'other files',allowedOperations:'edit model',stopConditions:'failed tests'};
  store.plan(cwd,'main',taskScope);
  await links.setEnabled({conversationId:A,policyRevision:rev(),enabled:true});
  await links.link({conversationId:A,policyRevision:rev(),taskId:1,taskRevision:1,linkCount:0,
    threadId:tid,checkpoint:'plan',evidence:'none',remaining:'checks'});
  const governed={thread_id:tid,prompt:'requested fixture work',sandbox:'workspace-write',wait_seconds:2,agy_task:selector};
  denied(await dispatch(governed));
  await links.approve({conversationId:A,policyRevision:rev(),...selector});
  denied(await dispatch({...governed,agy_task:{...selector,linkCount:2}}));
  denied(await dispatch({...governed,agy_task:{...selector,unknown:1}}));
  denied(await dispatch({...governed,sandbox:'read-only'}));
  const {agy_task,...missing}=governed;
  denied(await dispatch(missing));
  assert.equal(store.status(cwd).tasks[0].status,'approved');
  assert.equal(reservations.read().active.length,0);
  const result=ok(await dispatch(governed,true));
  assert.equal(result.status,'completed');assert.equal(result.thread_id,tid);
  const wire=JSON.parse(result.latest_message), envelope=JSON.parse(wire.text.slice(wire.text.indexOf('\n')+1));
  assert.equal(wire.sandbox,'workspace-write');
  assert.deepEqual(envelope,{approvedScope:{...selector,mode:'write',...taskScope,dependsOn:[]},requestedWork:governed.prompt});
  const finished=store.status(cwd).tasks[0];
  assert.equal(finished.status,'completed');
  assert.deepEqual(finished.governance.runtime.terminal,{threadId:tid,turnId:result.turn_id,status:'completed'});
  assert.equal(finished.governance.acceptance,null);
  denied(await dispatch(governed));
  assert.equal(reservations.read().active.length,0);

  // Review tasks use a fresh thread with an explicit read-only sandbox.
  const review = {taskId:2,taskRevision:1,linkCount:1};
  store.plan(cwd,'review',{...taskScope,mode:'review',allowedOperations:'inspect model and report'});
  await links.link({conversationId:A,policyRevision:rev(),...review,linkCount:0,
    threadId:null,checkpoint:'review plan',evidence:'none',remaining:'inspect'});
  await links.approve({conversationId:A,policyRevision:rev(),...review});
  const inspect={cwd,prompt:'inspect fixture',sandbox:'read-only',wait_seconds:2,agy_task:review};
  denied(await dispatch({...inspect,thread_id:tid}));
  denied(await dispatch({...inspect,sandbox:'workspace-write'}));
  assert.equal(store.status(cwd).tasks[1].status,'approved');
  assert.equal(reservations.read().active.length,0);
  const readOnly=ok(await dispatch(inspect,true));
  assert.equal(readOnly.status,'completed');
  assert.notEqual(readOnly.thread_id,tid);
  const readWire=JSON.parse(readOnly.latest_message);
  const readEnvelope=JSON.parse(readWire.text.slice(readWire.text.indexOf('\n')+1));
  assert.equal(readWire.sandbox,'read-only');
  assert.equal(readEnvelope.approvedScope.mode,'review');
  assert.deepEqual(store.status(cwd).tasks[1].governance.runtime.terminal,
    {threadId:readOnly.thread_id,turnId:readOnly.turn_id,status:'completed'});
  assert.equal(store.status(cwd).tasks[1].governance.acceptance,null);

  // A live governed turn cannot receive new instructions even after the
  // governance preference changes. Explicit owned interruption remains legal.
  const held={taskId:3,taskRevision:1,linkCount:1};
  store.plan(cwd,'main',{...taskScope,goal:'Hold fixture'});
  await links.link({conversationId:A,policyRevision:rev(),...held,linkCount:0,
    threadId:tid,checkpoint:'hold plan',evidence:'none',remaining:'interrupt'});
  await links.approve({conversationId:A,policyRevision:rev(),...held});
  const started=ok(await dispatch({...governed,prompt:'hold governed fixture',wait_seconds:0,agy_task:held}));
  assert.equal(started.status,'inProgress');
  const [live]=reservations.read().active;
  assert.deepEqual(live.task,held);
  assert.equal(live.turnId,started.turn_id);
  const running=store.status(cwd).tasks[2];
  assert.equal(running.status,'running');
  assert.deepEqual(running.governance.runtime.checkpoint,
    {threadId:tid,turnId:live.turnId,status:'running',at:running.governance.runtime.checkpoint.at});
  const steer={thread_id:tid,prompt:'out of approved scope',wait_seconds:0};
  const control=async(name,input)=>{
    const receipt=issue(A,name,input);
    assert.equal(receipt.decision,'allow');
    return call(name,{...input,...receipt.overwrite});
  };
  denied(await control('codex_steer',steer));
  await links.setEnabled({conversationId:A,policyRevision:rev(),enabled:false});
  denied(await control('codex_steer',steer));
  assert.deepEqual(reservations.read().active,[live]);
  const ordinary={...args,prompt:'echo cannot run concurrently'};
  denied(await dispatch(ordinary));
  ok(await control('codex_interrupt',{thread_id:tid}));
  for(let i=0;i<40&&reservations.read().active.length;i++)await delay(50);
  assert.equal(reservations.read().active.length,0);
  const interrupted=store.status(cwd).tasks[2];
  assert.equal(interrupted.status,'failed');
  assert.deepEqual(interrupted.governance.runtime.terminal,
    {threadId:tid,turnId:live.turnId,status:'interrupted'});
  assert.equal(interrupted.governance.acceptance,null);
  const resumedOrdinary=ok(await dispatch({...args,prompt:'echo ordinary after interruption'}));
  assert.equal(resumedOrdinary.status,'completed');

  // Joint workflow: an independently running actual panel SDK server and
  // the configured bridge share durable state; no direct Store mutations
  // or lifecycle calls are used in this part. Only local consent and the
  // App Server are offline fixtures.
  const panelScript = [
    'import {readFileSync} from "node:fs";',
    'import {StdioServerTransport} from "@modelcontextprotocol/sdk/server/stdio.js";',
    'import {SessionPolicy} from "./research-governance/session-policy.mjs";',
    'import {WorkspaceReservations} from "./research-governance/workspace-reservations.mjs";',
    'import {Store} from "./research-governance/store.mjs";',
    'import {createPanelServer} from "./research-governance/panel-mcp.mjs";',
    'const policy=new SessionPolicy('+JSON.stringify(state)+');',
    'const store=new Store('+JSON.stringify(taskHome)+');',
    'const reservations=new WorkspaceReservations(policy,store);',
    'const decisions={"governance-opt-in":"change-governance","governance-list":"view-tasks","governance-plan":"register-task","governance-detail":"view-task-detail","governance-link":"link-task","governance-approve-task":"approve-task-scope","governance-accept-task":"accept-task-result","governance-archive":"archive-task","panel-mode":"change-mode"};',
    'const presenter=async p=>({decision:decisions[p.kind]??"cancel"});',
    'const html=readFileSync("research-governance/panel.html","utf8");',
    'await createPanelServer({policy,reservations,store,presenter,html}).connect(new StdioServerTransport());'
  ].join('\n');
  const panel=new Client({name:'joint-governance-fixture',version:'1'});
  try {
    await panel.connect(new StdioClientTransport({command:process.execPath,
      args:['--input-type=module','-e',panelScript],cwd:root,stderr:'pipe'}));
    const panelCall=(name,input)=>panel.callTool({name,arguments:input});
    const pOk=async(name,input)=>{
      const r=await panelCall(name,input);
      assert.ok(!r.isError&&r.structuredContent,JSON.stringify(r));
      return r.structuredContent;
    };
    const pDenied=async(name,input)=>assert.equal((await panelCall(name,input)).isError,true);
    const pScope=id=>({conversationId:id,policyRevision:policy.read(id).revision});
    await pOk('panel_set_governance',{...pScope(A),enabled:true});
    await pOk('panel_set_governance',{...pScope(B),enabled:true});
    const list=await pOk('panel_tasks',pScope(A));
    const planned=await pOk('panel_plan_task',{...pScope(A),sequence:list.sequence,
      lane:'main',mode:'write',dependsOn:[],...taskScope,goal:'Joint SDK handoff'});
    const selection={taskId:planned.taskId,taskRevision:planned.taskRevision,linkCount:0};
    const notes={checkpoint:'before execution',evidence:'no execution yet',remaining:'execute and inspect'};
    await pOk('panel_link_task',{...pScope(A),...selection,threadId:tid,...notes});
    const original={...selection,linkCount:1};
    await pOk('panel_approve_task',{...pScope(A),...original});
    await pDenied('panel_link_task',{...pScope(B),...original,threadId:tid,...notes});
    await pOk('panel_link_task',{...pScope(B),...original,threadId:null,...notes,
      checkpoint:'fresh thread after handoff'});
    const handed={...selection,linkCount:2};
    const foreignDetail=await pOk('panel_task_detail',{...pScope(A),...handed});
    assert.equal(foreignDetail.association,'other');
    assert.equal(foreignDetail.link,null);
    assert.equal(foreignDetail.approvedForSelected,false);
    await pDenied('panel_approve_task',{...pScope(A),...original});
    denied(await dispatch({...governed,agy_task:original}));
    const bInput={cwd,prompt:'joint handoff execution',sandbox:'workspace-write',wait_seconds:2,agy_task:handed};
    const bDispatch=async input=>{
      const receipt=issue(B,'codex_run',input,true);
      assert.equal(receipt.decision,'allow');
      return call('codex_run',receipt.overwrite.Arguments);
    };
    denied(await bDispatch(bInput));
    await pOk('panel_approve_task',{...pScope(B),...handed});
    const joint=ok(await bDispatch(bInput));
    assert.equal(joint.status,'completed');
    assert.notEqual(joint.thread_id,tid);
    assert.ok(reservations.owned(B,joint.thread_id));
    assert.throws(()=>reservations.owned(A,joint.thread_id),/Workspace reservation unavailable/);
    const jointWire=JSON.parse(joint.latest_message);
    assert.deepEqual(JSON.parse(jointWire.text.slice(jointWire.text.indexOf('\n')+1)).approvedScope,
      {...handed,mode:'write',...taskScope,goal:'Joint SDK handoff',dependsOn:[]});
    const settled=await pOk('panel_task_detail',{...pScope(B),...handed});
    assert.equal(settled.status,'completed');
    const provenance=settled.runtime.modelEvidence;
    assert.deepEqual(provenance.selectedProfile,profile);
    assert.equal(provenance.selectedSource,'session-policy-at-admission');
    assert.equal(provenance.threadConfiguration.source,'thread/start');
    assert.equal(provenance.threadConfiguration.threadId,joint.thread_id);
    assert.equal(provenance.actualModel,null);
    assert.equal(provenance.actualSource,'unknown');
    assert.deepEqual(provenance.reroutes,[{source:'model/rerouted',threadId:joint.thread_id,turnId:joint.turn_id,fromModel:'fake-model',toModel:'fixture-routed'}]);
    const otherAfter=await pOk('panel_task_detail',{...pScope(A),...handed});
    assert.equal(otherAfter.runtime,null);
    assert.deepEqual(settled.runtime.terminal,{threadId:joint.thread_id,turnId:joint.turn_id,status:'completed'});
    const evaluation={...handed,reservationId:settled.runtime.reservationId,
      threadId:joint.thread_id,turnId:joint.turn_id,evaluation:'Verified offline fixture result'};
    await pDenied('panel_accept_task',{...pScope(A),...evaluation});
    await pOk('panel_set_mode',{conversationId:B,revision:policy.read(B).revision,mode:'native'});
    await pOk('panel_set_governance',{...pScope(B),enabled:false});
    assert.equal(issue(B,'codex_run',bInput).decision,'deny');
    assert.equal((await pOk('panel_accept_task',{...pScope(B),...evaluation})).status,'accepted');
    assert.equal((await pOk('panel_archive_task',{...pScope(B),...handed,summary:'Fixture accepted'})).archivedFrom,'accepted');
    const archived=store.status(cwd).tasks.find(t=>t.id===handed.taskId);
    assert.equal(archived.status,'archived');
    assert.equal(archived.governance.sessionLinks.length,2);
    assert.deepEqual(archived.governance.runtime.modelEvidence,provenance);
    assert.equal(archived.governance.acceptance.source,'local-confirmed-runtime-acceptance');
    assert.equal(reservations.read().active.length,0);
  } finally { await panel.close(); }
});
