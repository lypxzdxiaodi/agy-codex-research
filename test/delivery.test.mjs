import test from 'node:test';
import assert from 'node:assert/strict';
import {SessionPolicy} from '../src/session-policy.mjs';
import {brief,waitBudget,deliveryHandler,changeDelivery} from '../src/delivery.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

test('delivery is conversation specific and cannot activate collaboration or bypass revision checks',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'delivery-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const p=new SessionPolicy(dir),id=randomUUID();p.observe(id,dir);
  assert.throws(()=>changeDelivery(p,id,0,'economy','background'));
  p.setMode(id,'hybrid',0);
  assert.match(JSON.stringify(p.invocation(id,dir)),/Economy delivery/);
  assert.deepEqual(p.invocation(id,dir),{});
  assert.throws(()=>changeDelivery(p,id,0,'economy','background'));
  const after=changeDelivery(p,id,1,'economy','background');
  assert.equal(after.revision,1);
  assert.equal(after.modelPreference,undefined);
  assert.throws(()=>changeDelivery(p,id,1,'economy','standard'));
  assert.throws(()=>changeDelivery(p,id,1,'background','unrestricted'));
  assert.match(JSON.stringify(p.invocation(id,dir)),/Background delivery/);
  assert.deepEqual(p.invocation(id,dir),{});
});
test('bounded wait returns a receipt without polling or duplicating work',async()=>{
  assert.equal(waitBudget('standard','codex_wait',1800,true),300);
  assert.equal(waitBudget('economy','codex_run',90,false),240);
  assert.equal(waitBudget('economy','codex_run',0,true),0);
  const args={prompt:'unchanged',wait_seconds:1800};let called=0;
  const wrapped=deliveryHandler(async a=>{
    called++;assert.equal(a.wait_seconds,0);assert.equal(a.prompt,args.prompt);
    return {content:[{type:'text',text:JSON.stringify({thread_id:'thread',turn_id:'turn',status:'inProgress',current_activity:['secret'],latest_message:'secret'})}]};
  },'background','codex_run',true);
  const result=await wrapped(args);
  assert.equal(called,1);assert.equal(args.wait_seconds,1800);
  assert.doesNotMatch(JSON.stringify(result),/secret/);
  const report=JSON.parse(result.content[0].text);
  assert.equal(report.thread_id,'thread');assert.match(report.hint,/No polling/);
});
test('brief reports omit logs and retain pending request IDs, errors and terminal state',()=>{
  const r={status:'completed',thread_id:'t',turn_id:'u',latest_message:'数'.repeat(1200),
    earlier_messages:['secret'],diff_preview:'secret',files_changed:[{path:'secret'}],recent_commands:['secret']};
  assert.equal(brief(r,'standard'),r);
  const out=brief(r,'economy');
  assert.equal(out.files_changed_count,1);assert.equal(out.latest_message.length,900);assert.equal(out.truncated,true);
  assert.doesNotMatch(JSON.stringify(out),/secret/);
  const p=brief({...r,status:'waitingForInput',pending_requests:[{request_id:'req',type:'approve_command',command:'secret'}]},'background');
  assert.equal(p.pending_requests[0].request_id,'req');assert.doesNotMatch(JSON.stringify(p),/secret/);
  assert.equal(brief({...r,error:'oops'},'economy').error,'oops');
});
