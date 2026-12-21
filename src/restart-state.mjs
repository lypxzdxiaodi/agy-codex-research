import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {workspaceFor,workspacesConflict} from './canonical-workspace.mjs';

// A live or reused PID, permission error or missing record always blocks this path.
// Absence alone never authorizes release. Only the local panel can request it,
// after exact latest-turn evidence and explicit confirmation of stopped writers.
function absent(pid){
  if(!Number.isSafeInteger(pid)||pid<=0||pid>2147483647)return false;
  try{process.kill(pid,0);return false}catch(e){return e.code==='ESRCH'}
}
export function detachedPair(r){
  const pair=r.originProcesses;
  return !!r.processWitness && !!pair && pair.bridge!==pair.server &&
    absent(pair.bridge)&&absent(pair.server);
}
// Legacy migration only. The offline operator checks the stopped host and its
// dedicated runtime. This is separate from a witnessed ChildProcess exit.
export function verifiedOffline(r){
  const v=r.offlineStop;
  return !!v&&!r.originProcesses&&!!r.processWitness&&!!r.turnId&&
    v.reservation===r.id&&v.thread===r.threadId&&v.turn===r.turnId&&
    v.generation===r.processWitness.generation&&v.conversation===r.conversationId;
}
export function recoveryRoute(r){
  if(!r?.turnId)return 'unbound';
  if(r.uncertain&&r.processWitness?.exited===true)return 'witnessed';
  if(!r.originProcesses)return verifiedOffline(r)?'offline':'legacy';
  return detachedPair(r)?'detached':'live';
}
const fail=()=>{throw Error('Refresh workspace status')};
export function restartNote(ledger,s){
  const r=ledger.active.find(x=>x.conversationId===s.id);
  if(r){
    const route=recoveryRoute(r);
    if(['live','unbound'].includes(route)&&!r.uncertain)return;
    return {key:r.id+':check',text:'AGY workspace reserved. Check one owned codex_status if known. Do not repeat dispatch, wait or recover. Direct the user to Workspace in the conversation panel. Never infer that remote jobs stopped.'};
  }
  const last=ledger.lastRecovery?.[s.id];
  if(last&&['interrupted','completed','failed'].includes(last.status))
    return {key:last.id+':clear',text:'AGY reservation cleared locally ('+last.status+'). No replay. On an authorized continuation, reconcile existing outputs and remote job IDs first. Never duplicate an experiment or assume success.'};
}
export class RestartPanel {
  constructor(policy,store,statusReader){
    this.policy=policy;this.store=store;this.read=statusReader;this.tickets=new Map();
  }
  async check({conversationId:id,view,ticket},valid,signal){
    const old=this.tickets.get(view);
    this.tickets.delete(view);
    if(!valid()||signal?.aborted)fail();
    const s=this.policy.read(id),ledger=this.store.read();
    if(!s.observed)fail();
    const r=ledger.active.find(x=>x.conversationId===id);
    if(!r){
      if(ticket)fail();
      const ws=workspaceFor(s.cwd,s.cwd);
      if(ledger.active.some(x=>workspacesConflict(ws,x.workspace)))return {state:'other'};
      return {state:'free'};
    }
    const route=recoveryRoute(r);
    if(!['witnessed','detached','offline'].includes(route)){
      if(ticket)fail();
      return {state:route};
    }
    const {threadId,turnId}=r;
    const snapshot=this.store.owned(id,threadId);
    if(!isDeepStrictEqual(snapshot.active,r)||!isDeepStrictEqual(workspaceFor(s.cwd,r.workspace.cwd),r.workspace))fail();
    const scope={conversationId:id,revision:s.revision,threadId};
    const match=()=>valid()&&!signal?.aborted&&old?.until>Date.now()&&old.ticket===ticket&&
      isDeepStrictEqual(old.snapshot,snapshot)&&isDeepStrictEqual(old.scope,scope);
    if(ticket&&!match())fail();
    const report=await this.read(scope,signal);
    if(!valid()||signal?.aborted||this.policy.read(id).revision!==s.revision||
      !isDeepStrictEqual(snapshot,this.store.owned(id,threadId))||route!==recoveryRoute(r))fail();
    const status=report.agy_observed_terminal_status;
    if(report.thread_id!==threadId||report.turn_id!==turnId||report.agy_recovery_state!=='exact_terminal_observed'||
       !['completed','failed','interrupted'].includes(status)){
      if(ticket)fail();
      return {state:'unverified'};
    }
    if(ticket){
      if(!match()||old.status!==status)fail();
      this.store.settleRecovered({...scope,snapshot,status,panel:true});
      return {state:'settled',status};
    }
    for(const [v,t] of this.tickets)if(t.until<=Date.now())this.tickets.delete(v);
    const token=randomUUID();
    this.tickets.set(view,{snapshot,scope,status,ticket:token,until:Date.now()+90000});
    return {state:'ready',threadId,turnId,status,cwd:r.workspace.cwd,ticket:token};
  }
}
