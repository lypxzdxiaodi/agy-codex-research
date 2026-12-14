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
 assert.equal(store.status(root).tasks[0].status,'running');
 const running=store.status(root).tasks[0].governance.runtime.checkpoint;
 assert.deepEqual(running,{threadId:'thread-a',turnId:'turn-a',status:'running',at:running.at});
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
 reservations.markUncertain(r.id);
 assert.deepEqual(store.status(root).tasks[0],finished);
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

test('running projection failure retains exact durable turn and uncertainty is retryable without dispatch',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const r=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 reservations.bindThread(r.id,'thread-a');
 reservations.bindProcessGeneration(r.id,'thread-a','cccccccc-cccc-4ccc-8ccc-cccccccccccc');
 const original=store.transaction.bind(store);
 store.transaction=()=>{throw Error('fixture task Store unavailable')};
 assert.throws(()=>reservations.bindTurn(r.id,'thread-a','turn-a'),/fixture task Store/);
 assert.equal(reservations.read().active[0].turnId,'turn-a');
 assert.throws(()=>reservations.markUncertain(r.id),/fixture task Store/);
 assert.equal(reservations.read().active[0].uncertain,true);
 assert.throws(()=>reservations.recordProcessExit(r.id,'thread-a','cccccccc-cccc-4ccc-8ccc-cccccccccccc'),/fixture task Store/);
 assert.equal(reservations.read().active[0].processWitness.exited,true);
 store.transaction=original;
 assert.equal(store.status(root).tasks[0].status,'dispatching');
 assert.throws(()=>reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'}));
 const q=new WorkspaceReservations(new SessionPolicy(policy.base),new Store(store.base));
 q.markUncertain(r.id);
 const uncertain=store.status(root).tasks[0];
 assert.equal(uncertain.status,'uncertain');
 assert.deepEqual(uncertain.governance.runtime.checkpoint,{threadId:'thread-a',turnId:'turn-a',status:'uncertain',at:uncertain.governance.runtime.checkpoint.at});
 q.markUncertain(r.id);
 assert.deepEqual(store.status(root).tasks[0],uncertain);
 assert.throws(()=>q.settle(r.id,'thread-a','wrong','completed'));
 q.settle(r.id,'thread-a','turn-a','completed');
 assert.equal(store.status(root).tasks[0].status,'completed');
 assert.equal(store.status(root).tasks[0].governance.acceptance,null);
});

test('uncertain before a turn is bound never fabricates a running checkpoint',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const r=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 reservations.markUncertain(r.id);
 const first=store.status(root).tasks[0];
 assert.equal(first.status,'uncertain');
 assert.deepEqual(first.governance.runtime.checkpoint,{threadId:null,turnId:null,status:'uncertain',at:first.governance.runtime.checkpoint.at});
 assert.throws(()=>reservations.settle(r.id,'thread-a','turn-a','completed'));
 assert.throws(()=>store.cancel(root,1,'fake'));
 reservations.bindThread(r.id,'thread-a');reservations.bindTurn(r.id,'thread-a','turn-a');
 const later=store.status(root).tasks[0];
 assert.equal(later.status,'uncertain');
 assert.equal(later.governance.runtime.checkpoint.threadId,'thread-a');
 assert.equal(later.governance.runtime.checkpoint.turnId,'turn-a');
 assert.equal(later.governance.runtime.terminal,undefined);
 assert.equal(reservations.read().active.length,1);
});

test('orphan admission cancellation requires absent conflicting reservations, exact snapshot and distinct local consent',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const original=reservations.transaction.bind(reservations);
 reservations.transaction=fn=>{fn(reservations.read());throw Error('fixture reservation persistence failure');};
 assert.throws(()=>reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'}),/fixture reservation/);
 reservations.transaction=original;
 const stranded=store.status(root).tasks[0], reservationId=stranded.governance.runtime.reservationId;
 const args={conversationId:a,policyRevision:2,...task,reservationId};
 const present=async p=>{
  assert.equal(p.kind,'governance-orphan-cancel');
  assert.equal(p.reservationId,reservationId);
  assert.equal(p.requiresExternalWritersStopped,true);
  return {decision:'cancel-orphan'};
 };
 const repair=new TaskSessionLinks(policy,reservations,store,present);
 await assert.rejects(repair.reconcileOrphan({...args,reservationId:b}));
 await assert.rejects(repair.reconcileOrphan({...args,conversationId:b,policyRevision:0}));
 await assert.rejects(repair.reconcileOrphan({...args,decision:'cancel-orphan'}));
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>({decision:'release'})).reconcileOrphan(args));
 const abort=new AbortController();
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>{abort.abort();return {decision:'cancel-orphan'}}).reconcileOrphan(args,abort.signal));
 // A different conversation can acquire this workspace while the dialog is
 // open. The post-consent CAS must reject instead of editing the task.
 policy.setMode(b,'hybrid',0);
 let blocker;
 const raced=new TaskSessionLinks(policy,reservations,store,async()=>{
  blocker=reservations.reserve({conversationId:b,revision:1,cwd:root});
  return {decision:'cancel-orphan'};
 });
 await assert.rejects(raced.reconcileOrphan(args));
 await assert.rejects(repair.reconcileOrphan(args));
 assert.deepEqual(store.status(root).tasks[0],stranded);
 reservations.bindThread(blocker.id,'other-thread');reservations.bindTurn(blocker.id,'other-thread','other-turn');
 reservations.settle(blocker.id,'other-thread','other-turn','completed');
 const stale=new TaskSessionLinks(policy,reservations,store,async()=>{
  policy.setMode(a,'native',2);
  return {decision:'cancel-orphan'};
 });
 await assert.rejects(stale.reconcileOrphan(args));
 await links.setEnabled({conversationId:a,policyRevision:3,enabled:false});
 const before=fs.readFileSync(reservations.file);
 const policyBefore=fs.readFileSync(policy.file(a));
 const cancelled=await repair.reconcileOrphan({...args,policyRevision:4});
 assert.equal(cancelled.status,'cancelled');
 assert.ok(fs.readFileSync(reservations.file).equals(before));
 assert.ok(fs.readFileSync(policy.file(a)).equals(policyBefore));
 const finished=store.status(root).tasks[0];
 assert.equal(finished.status,'cancelled');
 assert.deepEqual(finished.governance.runtime.orphanCancellation,cancelled.orphanCancellation);
 assert.equal(finished.governance.runtime.terminal,undefined);
 assert.equal(finished.thread_id,undefined);
 assert.equal(finished.governance.acceptance,null);
 await assert.rejects(repair.reconcileOrphan({...args,policyRevision:4}));
 assert.throws(()=>store.accept(root,1,1));
 assert.throws(()=>store.revise(root,1,1,{}));
 store.archive(root,1,'orphan cancelled; no verified outcome');
 assert.equal(store.status(root).tasks[0].governance.archivedFrom,'cancelled');
 store.plan(root,'main',{goal:'Dependent',scope:'model only',checks:'unit',dependsOn:[1]});
 store.approve(root,2,1);
 assert.throws(()=>store.prepare(root,2),/dependencies/);
});

test('orphan reconciliation never clears a real reservation or a terminal result',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const r=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 let presented=0;
 const repair=new TaskSessionLinks(policy,reservations,store,async()=>{presented++;return {decision:'cancel-orphan'}});
 const args={conversationId:a,policyRevision:2,...task,reservationId:r.id};
 await assert.rejects(repair.reconcileOrphan(args));
 reservations.bindThread(r.id,'thread-a');reservations.bindTurn(r.id,'thread-a','turn-a');
 reservations.markUncertain(r.id);
 await assert.rejects(repair.reconcileOrphan(args));
 reservations.settle(r.id,'thread-a','turn-a','completed');
 await assert.rejects(repair.reconcileOrphan(args));
 assert.equal(presented,0);
 assert.equal(store.status(root).tasks[0].governance.runtime.terminal.status,'completed');
});

test('trusted acceptance requires exact settled evidence and explicit human evaluation, even after opt-out',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const r=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 reservations.bindThread(r.id,'thread-a');reservations.bindTurn(r.id,'thread-a','turn-a');
 const args={conversationId:a,policyRevision:2,...task,reservationId:r.id,threadId:'thread-a',turnId:'turn-a',evaluation:'Personally checked unit test report and scope.'};
 let shown=0;
 const accept=new TaskSessionLinks(policy,reservations,store,async p=>{
  shown++;assert.equal(p.kind,'governance-accept-task');assert.equal(p.terminal.status,'completed');
  assert.equal(p.checks,'unit tests');assert.equal(p.evaluation,args.evaluation);
  return {decision:'accept-task-result'};
 });
 await assert.rejects(accept.accept(args));assert.equal(shown,0);
 const original=reservations.transaction.bind(reservations);
 reservations.transaction=fn=>{fn(reservations.read());throw Error('fixture release persistence failure');};
 assert.throws(()=>reservations.settle(r.id,'thread-a','turn-a','completed'));
 reservations.transaction=original;
 await assert.rejects(accept.accept(args));assert.equal(shown,0);
 reservations.settle(r.id,'thread-a','turn-a','completed');
 for(const patch of [{turnId:'wrong'},{threadId:'wrong'},{reservationId:b},{conversationId:b,policyRevision:0},
  {taskRevision:2},{linkCount:2},{evaluation:''},{decision:'accept-task-result'}])
  await assert.rejects(accept.accept({...args,...patch}));
 assert.equal(shown,0);
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>({decision:'accept'})).accept(args));
 const abort=new AbortController();
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>{abort.abort();return {decision:'accept-task-result'}}).accept(args,abort.signal));
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>{policy.setMode(a,'native',2);return {decision:'accept-task-result'}}).accept(args));
 await links.setEnabled({conversationId:a,policyRevision:3,enabled:false});
 policy.setMode(b,'hybrid',0);
 let blocker;
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>{
  blocker=reservations.reserve({conversationId:b,revision:1,cwd:root});return {decision:'accept-task-result'};
 }).accept({...args,policyRevision:4}));
 reservations.bindThread(blocker.id,'other-thread');reservations.bindTurn(blocker.id,'other-thread','other-turn');
 reservations.settle(blocker.id,'other-thread','other-turn','completed');
 assert.equal(store.status(root).tasks[0].governance.acceptance,null);
 const result=await accept.accept({...args,policyRevision:4});
 assert.equal(result.status,'accepted');assert.equal(result.acceptance.source,'local-confirmed-runtime-acceptance');
 assert.equal(result.acceptance.reservationId,r.id);assert.equal(result.acceptance.policyRevision,4);
 await assert.rejects(accept.accept({...args,policyRevision:4}));
 store.archive(root,1,'human reviewed');
 assert.equal(store.status(root).tasks[0].governance.archivedFrom,'accepted');
 store.plan(root,'main',{goal:'Dependent',scope:'model only',checks:'unit',dependsOn:[1]});
 store.approve(root,2,1);assert.equal(store.prepare(root,2).task_id,2);
});

test('failed terminal evidence cannot be accepted by local confirmation',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const r=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 reservations.bindThread(r.id,'thread-a');reservations.bindTurn(r.id,'thread-a','turn-a');
 reservations.settle(r.id,'thread-a','turn-a','failed');
 let shown=0;
 const accept=new TaskSessionLinks(policy,reservations,store,async()=>{shown++;return {decision:'accept-task-result'}});
 await assert.rejects(accept.accept({conversationId:a,policyRevision:2,...task,reservationId:r.id,
  threadId:'thread-a',turnId:'turn-a',evaluation:'claim all checks passed'}));
 assert.equal(shown,0);assert.equal(store.status(root).tasks[0].governance.acceptance,null);
});

test('bounded task summaries and local plan intake are independent of collaboration, stale or duplicate plans fail closed',async t=>{
 const {policy,store,reservations,root,other}=fixture(t);
 const seen=[];
 const links=new TaskSessionLinks(policy,reservations,store,async p=>{
  seen.push(p);
  return {decision:p.kind==='governance-list'?'view-tasks':p.kind==='governance-plan'?'register-task':'change-governance'};
 });
 const scope={conversationId:a,policyRevision:0};
 const first=await links.listTasks(scope);
 assert.equal(first.sequence,1);assert.equal(first.tasks[0].taskId,1);
 assert.ok(!Object.hasOwn(first.tasks[0],'events'));assert.ok(!Object.hasOwn(first.tasks[0],'scope'));
 const brief={lane:'review',mode:'review',goal:'Review',scope:'Read only',checks:'Report',outOfScope:'Writes',allowedOperations:'Inspect',stopConditions:'Missing files',dependsOn:[1]};
 await assert.rejects(links.planTask({...scope,sequence:1,...brief}));
 await links.setEnabled({...scope,enabled:true});
 const plan={conversationId:a,policyRevision:1,sequence:1,...brief};
 for(const args of [{...plan,approved:true},{...plan,dependsOn:[99]},{...plan,dependsOn:[1,1]},{...plan,scope:''}])await assert.rejects(links.planTask(args));
 const denied=new TaskSessionLinks(policy,reservations,store,async()=>({decision:'cancel'}));
 await assert.rejects(denied.listTasks({...scope,policyRevision:1}));
 await assert.rejects(denied.planTask(plan));
 const result=await links.planTask(plan);
 assert.deepEqual(result,{conversationId:a,policyRevision:1,taskId:2,taskRevision:1,linkCount:0,status:'planned'});
 assert.equal(policy.read(a).mode,'native');assert.equal(store.status(root).tasks[1].governance.approval,null);
 await assert.rejects(links.planTask(plan));
 const race=new TaskSessionLinks(policy,reservations,store,async()=>{
   store.plan(root,'race',brief);return {decision:'register-task'};
 });
 await assert.rejects(race.planTask({...plan,sequence:2}));
 assert.equal(store.status(root).tasks.length,3);
 const changed=new TaskSessionLinks(policy,reservations,store,async()=>{
   policy.observe(a,other);return {decision:'view-tasks'};
 });
 await assert.rejects(changed.listTasks({...scope,policyRevision:1}));
 assert.equal(reservations.read().active.length,0);
});

test('exact task detail is locally confirmed, revision-bound and excludes other conversation identities and notes',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1,{checkpoint:'private checkpoint'}));
 const detail=new TaskSessionLinks(policy,reservations,store,async()=>({decision:'view-task-detail'}));
 const args={conversationId:b,policyRevision:0,taskId:1,taskRevision:1,linkCount:1};
 const other=await detail.taskDetail(args);
 assert.equal(other.association,'other');assert.equal(other.link,null);
 assert.ok(!JSON.stringify(other).includes(a));assert.ok(!JSON.stringify(other).includes('private checkpoint'));
 const own=await detail.taskDetail({...args,conversationId:a,policyRevision:1});
 assert.equal(own.link.checkpoint,'private checkpoint');assert.equal(own.intake.stopConditions,'failed tests');
 await assert.rejects(detail.taskDetail({...args,linkCount:0}));
 await assert.rejects(detail.taskDetail({...args,decision:'view-task-detail'}));
 const denied=new TaskSessionLinks(policy,reservations,store,async()=>({decision:'cancel'}));
 await assert.rejects(denied.taskDetail(args));
 const race=new TaskSessionLinks(policy,reservations,store,async()=>{
   store.revise(root,1,1,{goal:'changed',scope:'model',checks:'unit',outOfScope:'other',allowedOperations:'edit',stopConditions:'fail',reason:'change'});
   return {decision:'view-task-detail'};
 });
 await assert.rejects(race.taskDetail(args));
});

test('confirmed scope revision is exact, rejects association and policy races, and requires a fresh link and approval',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1));
 const selection={conversationId:a,policyRevision:1,taskId:1,taskRevision:1,linkCount:1};
 await links.approve(selection);
 const brief={goal:'Revised',scope:'model',checks:'unit',outOfScope:'other',allowedOperations:'edit',stopConditions:'fail',reason:'changed',dependsOn:[]};
 const args={...selection,...brief};
 const revise=new TaskSessionLinks(policy,reservations,store,async()=>({decision:'revise-task-scope'}));
 await assert.rejects(revise.reviseTask({...args,approved:true}));
 await assert.rejects(revise.reviseTask({...args,dependsOn:[1]}));
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>({decision:'cancel'})).reviseTask(args));
 const race=new TaskSessionLinks(policy,reservations,store,async()=>{
   await links.link(request(a,1,{linkCount:1}));return {decision:'revise-task-scope'};
 });
 await assert.rejects(race.reviseTask(args));
 const raced={...args,linkCount:2};
 const modeRace=new TaskSessionLinks(policy,reservations,store,async()=>{
   policy.setMode(a,'hybrid',1);return {decision:'revise-task-scope'};
 });
 await assert.rejects(modeRace.reviseTask(raced));
 await links.approve({...selection,policyRevision:2,linkCount:2});
 const result=await revise.reviseTask({...raced,policyRevision:2});
 assert.equal(result.taskRevision,2);assert.equal(result.status,'planned');
 const task=store.status(root).tasks[0];assert.equal(task.governance.approval,null);
 assert.equal(task.governance.revisions[0].approval.source,'local-confirmed-governance');
 await assert.rejects(links.approve({...selection,policyRevision:2,taskRevision:2,linkCount:2}));
 await links.link(request(a,2,{taskRevision:2,linkCount:2}));
 await links.approve({...selection,policyRevision:2,taskRevision:2,linkCount:3});
 assert.equal(store.status(root).tasks[0].status,'approved');
});

test('local archive preserves settled outcome, rejects stale, forged and cross-conversation requests',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});await links.link(request(a,1));policy.setMode(a,'hybrid',1);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:2,...task});
 const r=reservations.reserve({conversationId:a,revision:2,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 const args={conversationId:a,policyRevision:2,...task,summary:'Failed checks; follow-up required'};
 const archive=new TaskSessionLinks(policy,reservations,store,async()=>({decision:'archive-task'}));
 await assert.rejects(archive.archiveTask(args));
 reservations.bindThread(r.id,'thread-a');reservations.bindTurn(r.id,'thread-a','turn-a');
 reservations.settle(r.id,'thread-a','turn-a','failed');
 await assert.rejects(archive.archiveTask({...args,conversationId:b,policyRevision:0}));
 await assert.rejects(archive.archiveTask({...args,approved:true}));
 await assert.rejects(new TaskSessionLinks(policy,reservations,store,async()=>({decision:'cancel'})).archiveTask(args));
 const race=new TaskSessionLinks(policy,reservations,store,async()=>{policy.setMode(a,'native',2);return {decision:'archive-task'}});
 await assert.rejects(race.archiveTask(args));
 await links.setEnabled({conversationId:a,policyRevision:3,enabled:false});
 const result=await archive.archiveTask({...args,policyRevision:4});
 assert.equal(result.archivedFrom,'failed');assert.equal(result.status,'archived');
 const archived=store.status(root).tasks[0];
 assert.equal(archived.governance.runtime.terminal.status,'failed');assert.equal(archived.governance.acceptance,null);
 await assert.rejects(archive.archiveTask({...args,policyRevision:4}));
 store.plan(root,'main',{goal:'Dependent',scope:'model',checks:'unit',dependsOn:[1]});
 store.approve(root,2,1);
 assert.throws(()=>store.prepare(root,2),/dependencies/);
});

test('task model provenance freezes selected profile and distinguishes configuration from inference',async t=>{
 const {policy,reservations,store,links,root}=fixture(t);
 const profile={model:'fixture-model',effort:'medium'};
 await links.setEnabled({conversationId:a,policyRevision:0,enabled:true});
 await links.link(request(a,1));
 policy.setMode(a,'hybrid',1);
 policy.setModelPreference(a,profile,2);
 const task={taskId:1,taskRevision:1,linkCount:1};
 await links.approve({conversationId:a,policyRevision:3,...task});
 const res=reservations.reserve({conversationId:a,revision:3,cwd:root,taskSelection:task,sandbox:'workspace-write'});
 const read=()=>store.status(root).tasks[0].governance.runtime.modelEvidence;
 assert.deepEqual(read(),{selectedProfile:profile,selectedSource:'session-policy-at-admission',threadConfiguration:null,actualModel:null,actualSource:'unknown'});
 reservations.bindThread(res.id,'thread-a');
 const reply={thread:{id:'thread-a'},model:profile.model,reasoningEffort:profile.effort};
 assert.throws(()=>reservations.recordTaskModelResponse(res.id,'thread/resume',reply));
 assert.throws(()=>reservations.recordTaskModelResponse(res.id,'thread/start',{...reply,model:'other'}));
 assert.throws(()=>reservations.recordTaskModelResponse(res.id,'thread/start',{...reply,thread:{id:'foreign'}}));
 reservations.recordTaskModelResponse(res.id,'thread/start',reply);
 reservations.recordTaskModelResponse(res.id,'thread/start',reply);
 assert.throws(()=>reservations.recordTaskModelResponse(res.id,'thread/start',{thread:reply.thread}));
 const evidence=read();
 assert.deepEqual(evidence.threadConfiguration,{source:'thread/start',threadId:'thread-a',model:profile.model,effort:profile.effort});
 policy.setModelPreference(a,{model:'different',effort:'high'},3);
 assert.deepEqual(read(),evidence);
 const route={threadId:'thread-a',turnId:'turn-a',fromModel:profile.model,toModel:'fixture-routed',reason:'not persisted'};
 assert.throws(()=>reservations.recordTaskReroute(res.id,route));
 reservations.bindTurn(res.id,'thread-a','turn-a');
 assert.throws(()=>reservations.recordTaskModelResponse(res.id,'thread/start',reply));
 assert.throws(()=>reservations.recordTaskReroute(res.id,{...route,threadId:'foreign'}));
 assert.throws(()=>reservations.recordTaskReroute(res.id,{...route,turnId:'old'}));
 assert.throws(()=>reservations.recordTaskReroute(res.id,{...route,toModel:'invalid model'}));
 reservations.recordTaskReroute(res.id,route);
 reservations.recordTaskReroute(res.id,route);
 const routed={...evidence,reroutes:[{source:'model/rerouted',threadId:'thread-a',turnId:'turn-a',fromModel:profile.model,toModel:'fixture-routed'}]};
 assert.deepEqual(read(),routed);
 reservations.settle(res.id,'thread-a','turn-a','completed');
 assert.throws(()=>reservations.recordTaskReroute(res.id,route));
 assert.deepEqual(read(),routed);
});
