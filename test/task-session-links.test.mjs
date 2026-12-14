import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {SessionPolicy} from '../src/session-policy.mjs';
import {WorkspaceReservations} from '../src/workspace-reservations.mjs';
import {Store} from '../src/store.mjs';
import {TaskSessionLinks} from '../src/task-session-links.mjs';
import {DispatchLifecycle} from '../src/dispatch-lifecycle.mjs';
const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function fixture(t){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'agy-links-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const cwd=path.join(base,'project'),other=path.join(base,'other');fs.mkdirSync(cwd);fs.mkdirSync(other);
 const root=fs.realpathSync.native(cwd);
 const policy=new SessionPolicy(path.join(base,'sessions')),store=new Store(path.join(base,'tasks')),reservations=new WorkspaceReservations(policy,store);
 policy.observe(a,root);policy.observe(b,root);
 store.plan(root,'main',{goal:'Implement',scope:'model only',checks:'unit tests',outOfScope:'other files',allowedOperations:'edit model, run unit tests',stopConditions:'failed tests'});
 const presenter=async p=>({decision:p.kind==='governance-opt-in'?'change-governance':p.kind==='governance-approve-task'?'approve-task-scope':'link-task'});
 return {root,other,policy,reservations,store,links:new TaskSessionLinks(policy,reservations,store,presenter)};
}
const request=(conversationId,policyRevision,extra={})=>({conversationId,policyRevision,taskId:1,taskRevision:1,linkCount:0,threadId:null,
 checkpoint:'plan ready',evidence:'no checks run',remaining:'approval and tests',...extra});
test('local opt-in is independent of mode, persistent, and never an execution grant',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await assert.rejects(links.link(request(a,0)));
 const enabled=await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 assert.equal(enabled.mode,'native');assert.equal(enabled.policyRevision,1);
 assert.equal(new SessionPolicy(policy.base).read(a).governanceEnabled,true);
 assert.equal(policy.read(b).governanceEnabled,undefined);
 const first=await links.link(request(a,1));assert.equal(first.link.threadId,null);assert.equal(first.link.mode,'native');
 assert.equal(store.status(root).tasks[0].status,'planned');
 assert.throws(()=>store.prepare(root,1),/approved/);
 policy.setMode(a,'hybrid',1);assert.equal(policy.read(a).governanceEnabled,true);
 await links.approve({conversationId:a,policyRevision:2,taskId:1,taskRevision:1,linkCount:1});
 const reservation=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:{taskId:1,taskRevision:1,linkCount:1},sandbox:'workspace-write'});
 await links.setEnabled({conversationId:a,policyRevision:2,enabled:false});
 assert.equal(policy.read(a).mode,'hybrid');assert.equal(policy.read(a).governanceEnabled,false);
 assert.equal(reservations.read().active[0].id,reservation.id);
 assert.equal(store.status(root).tasks[0].governance.sessionLinks.length,1);
});
test('handoff records observed owned thread only; no cross-session thread transfer or workspace guessing',async t=>{
 const {policy,reservations,store,links,root,other}=fixture(t);
 policy.setMode(a,'hybrid',0);
 const r=reservations.reserve({conversationId:a,revision:1,cwd:root});
 reservations.bindThread(r.id,'thread-a');
 reservations.bindTurn(r.id,'thread-a','turn-a');
 await links.setEnabled({conversationId:a,policyRevision:1,enabled:true});
 await assert.rejects(links.link(request(a,2,{threadId:'thread-a'})));
 reservations.settle(r.id,'thread-a','turn-a','completed');
 await links.link(request(a,2,{threadId:'thread-a'}));
 await links.setEnabled({conversationId:b,policyRevision:0,enabled:true});
 await assert.rejects(links.link(request(b,1,{linkCount:1,threadId:'thread-a'})));
 await assert.rejects(links.link(request(b,1,{linkCount:1,threadId:'invented'})));
 const second=await links.link(request(b,1,{linkCount:1}));
 assert.equal(second.link.threadId,null);
 const task=store.status(root).tasks[0];
 assert.deepEqual(task.governance.sessionLinks.map(x=>x.conversationId),[a,b]);
 assert.equal(task.governance.sessionLinks[0].threadId,'thread-a');
 assert.equal(task.status,'planned');
 assert.equal(reservations.owned(a,'thread-a').conversationId,a);
 policy.observe(b,other);
 await assert.rejects(links.link(request(b,2,{linkCount:2})));
});
test('denial, forged consent, cancellation and policy/task races cannot write association',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 const deny=new TaskSessionLinks(policy,reservations,store,async()=>({decision:'cancel'}));
 await assert.rejects(deny.setEnabled({conversationId:a,policyRevision:0,enabled:true}));
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await assert.rejects(links.link({...request(a,1),decision:'link-task'}));
 const abort=new AbortController();
 const cancelled=new TaskSessionLinks(policy,reservations,store,async()=>{abort.abort();return {decision:'link-task'}});
 await assert.rejects(cancelled.link(request(a,1),abort.signal));
 const changed=new TaskSessionLinks(policy,reservations,store,async()=>{policy.setMode(a,'hybrid',1);return {decision:'link-task'}});
 await assert.rejects(changed.link(request(a,1)));
 const revised=new TaskSessionLinks(policy,reservations,store,async()=>{
  store.revise(root,1,1,{goal:'new',scope:'model',checks:'unit',outOfScope:'other',allowedOperations:'edit',stopConditions:'failed tests',reason:'changed'});
  return {decision:'link-task'};
 });
 await assert.rejects(revised.link(request(a,2)));
 assert.equal(store.status(root).tasks[0].governance.sessionLinks,undefined);
 await links.link(request(a,2,{taskRevision:2}));
 await assert.rejects(links.link(request(a,2,{taskRevision:2})));
});

test('association uses policy read lock, not a second policy write after ledger commit',async t=>{
 const {policy,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 const before=fs.readFileSync(policy.file(a));
 policy.mutate=()=>{throw Error('unexpected policy rewrite')};
 await links.link(request(a,1));
 assert.ok(fs.readFileSync(policy.file(a)).equals(before));
 assert.equal(store.status(root).tasks[0].governance.sessionLinks.length,1);
});

test('local approval binds the exact scope and current link, cannot use legacy prepare, and is invalidated by handoff',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 const approve={conversationId:a,policyRevision:1,taskId:1,taskRevision:1,linkCount:1};
 await assert.rejects(links.approve(approve));
 store.approve(root,1,1);
 await links.link(request(a,1));
 assert.equal(store.status(root).tasks[0].status,'planned');
 const legacy=store.status(root).tasks[0].governance.sessionLinks[0].supersededApproval;
 assert.equal(legacy.revision,1);assert.equal(legacy.source,undefined);
 const wrong=new TaskSessionLinks(policy,reservations,store,async()=>({decision:'accept'}));
 await assert.rejects(wrong.approve(approve));
 await assert.rejects(links.approve({...approve,decision:'approve-task-scope'}));
 const approved=await links.approve(approve);
 assert.equal(approved.approval.source,'local-confirmed-governance');assert.equal(approved.approval.conversationId,a);
 assert.equal(approved.approval.linkCount,1);assert.equal(store.status(root).tasks[0].status,'approved');
 assert.throws(()=>store.prepare(root,1),/guarded runtime/);
 assert.equal(reservations.read().active.length,0);
 await links.setEnabled({conversationId:b,policyRevision:0,enabled:true});
 await assert.rejects(links.approve({...approve,conversationId:b}));
 await links.link(request(b,1,{linkCount:1}));
 const handed=store.status(root).tasks[0];
 assert.equal(handed.status,'planned');assert.equal(handed.governance.approval,null);
 assert.deepEqual(handed.governance.sessionLinks[1].supersededApproval,approved.approval);
 await assert.rejects(links.approve(approve));
 await links.approve({...approve,conversationId:b,linkCount:2});
 assert.equal(store.status(root).tasks[0].governance.approval.conversationId,b);
});
test('local approval rechecks exact task and policy after confirmation',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});await links.link(request(a,1));
 const approve={conversationId:a,policyRevision:1,taskId:1,taskRevision:1,linkCount:1};
 const changed=new TaskSessionLinks(policy,reservations,store,async()=>{policy.setMode(a,'hybrid',1);return {decision:'approve-task-scope'}});
 await assert.rejects(changed.approve(approve));
 const revised=new TaskSessionLinks(policy,reservations,store,async()=>{
  store.revise(root,1,1,{goal:'new',scope:'model',checks:'unit',outOfScope:'other',allowedOperations:'edit',stopConditions:'failed tests',reason:'changed'});
  return {decision:'approve-task-scope'};
 });
 await assert.rejects(revised.approve({...approve,policyRevision:2}));
 const task=store.status(root).tasks[0];
 assert.equal(task.governance.approval,null);assert.equal(task.status,'planned');assert.equal(task.governance.revision,2);
 await assert.rejects(links.approve({...approve,policyRevision:2,taskRevision:2}));
});

test('governed lifecycle requires exact approved association and binds trusted terminal evidence across mode changes',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1));
 policy.setMode(a,'hybrid',1);
 const lifecycle=new DispatchLifecycle(reservations);
 const task={taskId:1,taskRevision:1,linkCount:1};
 const call=(extra={})=>({conversationId:a,revision:2,message:{params:{name:'codex_run',arguments:{cwd:root,sandbox:'workspace-write',...extra}}}});
 assert.throws(()=>lifecycle.admitStart(call()));
 assert.throws(()=>lifecycle.admitStart(call({agy_task:task})));
 await links.approve({conversationId:a,policyRevision:2,...task});
 assert.throws(()=>lifecycle.admitStart(call({agy_task:{...task,linkCount:2}})));
 assert.throws(()=>lifecycle.admitStart(call({agy_task:task,sandbox:'read-only'})));
 assert.equal(reservations.read().active.length,0);
 assert.equal(store.status(root).tasks[0].status,'approved');
 const admitted=lifecycle.admitStart(call({agy_task:task}));
 const id=admitted.reservationId;
 assert.equal(Object.hasOwn(admitted.message.params.arguments,'agy_task'),false);
 assert.deepEqual(reservations.read().active[0].task,task);
 assert.equal(store.status(root).tasks[0].governance.runtime.reservationId,id);
 assert.throws(()=>lifecycle.admitStart(call({agy_task:task})));
 assert.throws(()=>store.record(root,1,{status:'completed',thread_id:'fake',result:'fake',evidence:'fake'}));
 assert.throws(()=>store.cancel(root,1,'fake'));
 lifecycle.threadResponse(id,{thread:{id:'thread-a'}});
 lifecycle.beforeTurn(id);
 lifecycle.turnResponse(id,{turn:{id:'turn-a'}});
 policy.setMode(a,'native',2);
 await links.setEnabled({conversationId:a,policyRevision:3,enabled:false});
 assert.equal(lifecycle.notification('turn/completed',{threadId:'thread-a',turn:{id:'wrong',status:'completed'}}),false);
 assert.equal(store.status(root).tasks[0].status,'dispatching');
 // An independent reservation instance has the same exact persisted identity.
 const restarted=new WorkspaceReservations(new SessionPolicy(policy.base),new Store(store.base));
 restarted.settle(id,'thread-a','turn-a','completed');
 const finished=store.status(root).tasks[0];
 assert.equal(finished.status,'completed');
 assert.deepEqual(finished.governance.runtime.terminal,{threadId:'thread-a',turnId:'turn-a',status:'completed'});
 assert.equal(finished.governance.acceptance,null);
 assert.throws(()=>store.accept(root,1,1));
 assert.equal(restarted.read().active.length,0);
 policy.setMode(a,'hybrid',4);
 assert.throws(()=>restarted.reserve({conversationId:a,revision:5,cwd:root,taskSelection:task,sandbox:'workspace-write'}));
 const normal=restarted.reserve({conversationId:a,revision:5,cwd:root});
 assert.equal(normal.task,undefined);
});

test('partial cross-store admission cannot be retried and never yields an admitted reservation',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const args={conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'};
 const original=reservations.transaction.bind(reservations);
 // Inject a failure after the callback has committed the task Store,
 // before the global reservation is persisted.
 reservations.transaction=fn=>{fn(reservations.read());throw Error('fixture reservation persistence failure');};
 assert.throws(()=>reservations.reserve(args),/fixture reservation/);
 reservations.transaction=original;
 assert.equal(reservations.read().active.length,0);
 const stranded=store.status(root).tasks[0];
 assert.equal(stranded.status,'dispatching');
 assert.ok(stranded.governance.runtime.reservationId);
 assert.equal(stranded.governance.runtime.terminal,undefined);
 assert.throws(()=>reservations.reserve(args));
 assert.throws(()=>store.cancel(root,1,'unverified'));
});
test('terminal evidence is exact and idempotent after a partial reservation release',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const r=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 reservations.bindThread(r.id,'thread-a');reservations.bindTurn(r.id,'thread-a','turn-a');
 const original=reservations.transaction.bind(reservations);
 reservations.transaction=fn=>{fn(reservations.read());throw Error('fixture release persistence failure');};
 assert.throws(()=>reservations.settle(r.id,'thread-a','turn-a','completed'),/fixture release/);
 reservations.transaction=original;
 const finished=store.status(root).tasks[0];
 assert.equal(finished.status,'completed');
 assert.equal(reservations.read().active[0].id,r.id);
 assert.throws(()=>reservations.settle(r.id,'thread-a','turn-a','failed'));
 assert.throws(()=>reservations.settle(r.id,'thread-a','other','completed'));
 assert.equal(reservations.read().active.length,1);
 reservations.settle(r.id,'thread-a','turn-a','completed');
 assert.equal(reservations.read().active.length,0);
 assert.deepEqual(store.status(root).tasks[0],finished);
});
test('governed dispatch rejects an approved task with unaccepted dependencies',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 store.plan(root,'main',{goal:'Follow-up',scope:'model only',checks:'unit tests',outOfScope:'other files',
  allowedOperations:'edit model',stopConditions:'failed tests',dependsOn:[1]});
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1,{taskId:2}));policy.setMode(a,'hybrid',1);
 const task={taskId:2,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 assert.throws(()=>reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'}),/dependencies/);
 assert.equal(reservations.read().active.length,0);
 assert.equal(store.status(root).tasks[1].status,'approved');
});
