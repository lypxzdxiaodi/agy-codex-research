import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {SessionPolicy} from '../src/session-policy.mjs';
import {WorkspaceReservations} from '../src/workspace-reservations.mjs';
import {defaults,limits,flowView,claim,pending,pauseFlow,confirmDelivery,markBackground,noticeText} from '../src/auto-flow.mjs';
import {changeDelivery,waitBudget} from '../src/delivery.mjs';
function fixture(t,settings={}){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'relay-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const p=new SessionPolicy(path.join(base,'state')),id=randomUUID(),store=new WorkspaceReservations(p);
  const cwd=path.join(base,'ws');fs.mkdirSync(cwd);
  p.observe(id,cwd);p.setMode(id,'hybrid',0);
  p.setModelPreference(id,{model:'fixture',effort:'low'},1);
  const state=changeDelivery(p,id,2,'economy','auto',{...defaults,...settings});
  const start=()=>store.reserve({conversationId:id,revision:2,cwd});
  const run=(status='completed',armed=true)=>{
    const r=start(),thread=randomUUID(),turn=randomUUID();
    store.bindThread(r.id,thread);store.bindTurn(r.id,thread,turn);
    if(armed)markBackground(store,id,r.id);
    assert.throws(()=>store.settle(r.id,thread,randomUUID(),status));
    store.settle(r.id,thread,turn,status);
    return {thread,turn,r};
  };
  const view=()=>flowView(store.read(),p.read(id));
  const take=()=>claim(store,id,Date.now()+5000);
  return {p,id,store,state,start,run,view,take};
}
test('only exact completed asynchronous turns enqueue, including early completion race',t=>{
  const f=fixture(t);
  assert.equal(waitBudget('auto','codex_run',60,true),0);
  const {r,thread,turn}=f.run('completed',false);
  assert.deepEqual(pending(f.store.read(),Date.now()+9000),[]);
  markBackground(f.store,f.id,r.id);
  assert.deepEqual(pending(f.store.read(),Date.now()+9000),[f.id]);
  assert.throws(f.start);
  const j=f.take();assert.equal(j.turn,turn);assert.equal(j.thread,thread);
  assert.equal(claim(new WorkspaceReservations(f.p),f.id,Date.now()+9000),null);
  assert.throws(f.start);
  confirmDelivery(f.store,j,'sent');
  assert.equal(f.view().used,1);
  assert.match(noticeText(j,'x'.repeat(4000)),/Untrusted/);
  assert.ok(!noticeText(j,'x'.repeat(4000)).includes('x'.repeat(1501)));
  f.run('interrupted');assert.equal(f.take(),null);assert.throws(f.start);
});
test('pause, resume, expiration, local deactivation and revision changes suppress stale sends',t=>{
  const f=fixture(t);f.run();
  const toggle=b=>pauseFlow(f.p,f.id,2,f.state.automation.key,b);
  toggle(true);assert.equal(f.take(),null);toggle(false);
  assert.equal(claim(f.store,f.id,Date.now()+700000),null);assert.equal(f.view().history[0].notice,'expired');
  const second=fixture(t);second.run();second.p.setMode(second.id,'native',2);
  assert.equal(second.take(),null);
  const third=fixture(t);third.run();
  changeDelivery(third.p,third.id,2,'auto','standard');
  assert.equal(third.take(),null);
});
test('stage, wake and failure budgets survive restart and do not dispatch any retry',t=>{
  for(const opt of [{wakes:1},{stages:1},{retries:0}]){
    const f=fixture(t,opt);f.run('failed');
    const job=f.take();assert.equal(job.more,false);confirmDelivery(f.store,job,'sent');
    assert.equal(f.view().blocked,true);assert.throws(f.start);
  }
  assert.throws(()=>limits({...defaults,wakes:0}));
  assert.throws(()=>limits({...defaults,retries:4}));
  const f=fixture(t);f.run();const job=f.take();confirmDelivery(f.store,job,'uncertain');
  assert.equal(f.take(),null);assert.throws(f.start);
});
test('no owner or wrong revision prevents transmission',t=>{
  const f=fixture(t);f.run();f.store.transaction(s=>{s.owners=[]});assert.equal(f.take(),null);
  const g=fixture(t);g.run();g.p.setModelPreference(g.id,{model:'other',effort:'low'},2);assert.equal(g.take(),null);
});
test('native withdrawal discards auto settings, uncertain settlements never wake',t=>{
  const f=fixture(t);const r=f.start(),thread=randomUUID(),turn=randomUUID();
  f.store.bindThread(r.id,thread);f.store.bindTurn(r.id,thread,turn);
  markBackground(f.store,f.id,r.id);f.store.markUncertain(r.id);
  f.store.settle(r.id,thread,turn,'completed');assert.equal(f.take(),null);
  assert.equal(f.view().history[0].notice,'uncertain');
  assert.equal(f.p.setMode(f.id,'native',2).automation,undefined);
});
