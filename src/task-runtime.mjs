// Internal lifecycle only. No model-reported execution evidence.
// Lock order: policy -> reservations -> task Store. Record admission before
// reservation persistence; a partial write denies retry, never authorizes RPC.
import {isDeepStrictEqual} from 'node:util';
import {requireDependencies, modelRerouteObservation, MAX_MODEL_REROUTES} from './task-ledger-v2.mjs';
import {exactModelPreference} from './model-catalog.mjs';

const fail=()=>{throw Error('Governed task admission or settlement unavailable');};
const positive=n=>Number.isSafeInteger(n)&&n>0;
const stamp=()=>new Date().toISOString();
const exactSelection=s=>s&&typeof s==='object'&&!Array.isArray(s)&&
  Object.keys(s).length===3&&['taskId','taskRevision','linkCount'].every(k=>Object.hasOwn(s,k)&&positive(s[k]));

export function admitTask(store,reservation,selection,sandbox,preference=null) {
  if(!exactSelection(selection))fail();
  const {taskId,taskRevision,linkCount}=selection;
  const {id:reservationId,conversationId,threadId,workspace}=reservation;
  return store.transaction(workspace.root,state=>{
    if(state.root!==workspace.root)fail();
    const t=store.task(state,taskId),g=t.governance,a=g.approval,link=g.sessionLinks?.at(-1);
    if(t.status!=='approved'||t.dispatch||t.thread_id||g.runtime||!g.intake||
       g.revision!==taskRevision||a?.source!=='local-confirmed-governance'||
       a.revision!==taskRevision||a.conversationId!==conversationId||a.linkCount!==linkCount||
       !link||g.sessionLinks.length!==linkCount||link.conversationId!==conversationId||
       link.taskRevision!==taskRevision||link.threadId!==threadId||
       sandbox!==(t.mode==='review'?'read-only':'workspace-write')||
       (t.mode==='review'&&threadId!==null))fail();
    requireDependencies(state,t);
    if(state.tasks.some(x=>x.id!==taskId&&['dispatching','running','uncertain'].includes(x.status)))fail();
    const binding={taskId,taskRevision,linkCount};
    g.runtime={...binding,reservationId,conversationId,requestedThreadId:threadId,sandbox,at:stamp(),
      modelEvidence:{selectedProfile:preference===null?null:exactModelPreference(preference),
        selectedSource:preference===null?'unset':'session-policy-at-admission',
        threadConfiguration:null,actualModel:null,actualSource:'unknown'}};
    store.event(t,'dispatching','Trusted admission intent; does not establish a running or completed turn');
    return binding;
  });
}

// Record only the trusted thread/start or thread/resume configuration reply.
// It is not evidence of which model served an inference request.
export function recordTaskModelResponse(store,reservation,method,response) {
  const {task,workspace,id:reservationId,conversationId,threadId,turnId}=reservation;
  if(!task||!threadId||turnId!==null||response?.thread?.id!==threadId||
     !['thread/start','thread/resume'].includes(method))fail();
  return store.transaction(workspace.root,state=>{
    if(state.root!==workspace.root)fail();
    const t=store.task(state,task.taskId),r=t.governance.runtime,e=r?.modelEvidence;
    if(t.status!=='dispatching'||!e?.selectedProfile||r.reservationId!==reservationId||
       r.conversationId!==conversationId||r.taskRevision!==task.taskRevision||
       r.linkCount!==task.linkCount||r.taskId!==task.taskId||
       (r.requestedThreadId===null?method!=='thread/start':
         method!=='thread/resume'||r.requestedThreadId!==threadId))fail();
    if((response.model!==undefined&&response.model!==e.selectedProfile.model)||
       (response.reasoningEffort!==undefined&&response.reasoningEffort!==e.selectedProfile.effort))fail();
    const observation={source:method,threadId,model:response.model??null,effort:response.reasoningEffort??null};
    if(e.threadConfiguration!==null&&!isDeepStrictEqual(e.threadConfiguration,observation))fail();
    e.threadConfiguration=observation;
  });
}

// Record an exact, service-reported routing change, not proof of inference.
// Called under the reservation lock only after the trusted turn acknowledgement.
export function recordTaskReroute(store,reservation,params) {
  const {task,workspace,id:reservationId,conversationId,threadId,turnId,uncertain}=reservation;
  const observation=modelRerouteObservation(params);
  if(!task||uncertain||!observation||observation.threadId!==threadId||observation.turnId!==turnId)fail();
  return store.transaction(workspace.root,state=>{
    if(state.root!==workspace.root)fail();
    const t=store.task(state,task.taskId),g=t.governance,r=g.runtime;
    if(t.status!=='running'||!r||r.terminal||r.reservationId!==reservationId||
       r.conversationId!==conversationId||r.taskId!==task.taskId||r.taskRevision!==task.taskRevision||
       r.linkCount!==task.linkCount||g.revision!==task.taskRevision||
       r.checkpoint?.threadId!==threadId||r.checkpoint?.turnId!==turnId)fail();
    // Do not synthesize provenance for historical ledgers. Preserve unique
    // observed route pairs, bounded; not an exhaustive inference timeline.
    const e=r.modelEvidence;
    if(!e)return false;
    const prior=e.reroutes??[];
    if(prior.some(x=>isDeepStrictEqual(x,observation)))return false;
    if(prior.length>=MAX_MODEL_REROUTES)fail();
    e.reroutes=[...prior,observation];
    return true;
  });
}

// A checkpoint is a projection of a durably bound reservation, never a
// model report. The reservation is written first while holding its lock:
// if this Store write fails, the exact turn/uncertainty remains recoverable.
export function checkpointTask(store,reservation) {
  const {task,workspace,id:reservationId,conversationId,threadId,turnId,uncertain}=reservation;
  if(!task||(turnId!==null&&threadId===null)||(!uncertain&&(!threadId||!turnId)))fail();
  const status=uncertain?'uncertain':'running';
  return store.transaction(workspace.root,state=>{
    if(state.root!==workspace.root)fail();
    const t=store.task(state,task.taskId),g=t.governance,r=g.runtime;
    if(!r||r.reservationId!==reservationId||r.conversationId!==conversationId||
       r.taskId!==task.taskId||r.taskRevision!==task.taskRevision||r.linkCount!==task.linkCount||
       g.revision!==task.taskRevision||(r.requestedThreadId!==null&&r.requestedThreadId!==threadId))fail();
    // A terminal Store write may already have succeeded while reservation
    // release failed. Never regress terminal evidence to running/uncertain.
    if(r.terminal){
      if(r.terminal.threadId!==threadId||r.terminal.turnId!==turnId)fail();
      return;
    }
    if(!['dispatching','running','uncertain'].includes(t.status))fail();
    const prior=r.checkpoint;
    if(prior&&((prior.threadId!==null&&prior.threadId!==threadId)||
       (prior.turnId!==null&&prior.turnId!==turnId)||
       (prior.status==='uncertain'&&status!=='uncertain')))fail();
    if(prior?.status===status&&prior.threadId===threadId&&prior.turnId===turnId)return;
    r.checkpoint={threadId,turnId,status,at:stamp()};
    store.event(t,status,status==='running'?'Exact App Server turn acknowledgement; completion unknown':
      'Durable reservation uncertainty; reconciliation required');
  });
}

// Called only after exact reservation/thread/turn validation, including the
// independent witnessed recovery path. Store before release; if release fails
// the same terminal evidence is idempotent, contradictory evidence is denied.
export function settleTask(store,reservation,status) {
  const {task,workspace,id:reservationId,conversationId,threadId,turnId}=reservation;
  if(!task||!threadId||!turnId||!['completed','failed','interrupted'].includes(status))fail();
  return store.transaction(workspace.root,state=>{
    if(state.root!==workspace.root)fail();
    const t=store.task(state,task.taskId),g=t.governance,r=g.runtime;
    if(!r||r.reservationId!==reservationId||r.conversationId!==conversationId||
       r.taskId!==task.taskId||r.taskRevision!==task.taskRevision||r.linkCount!==task.linkCount||
       g.revision!==task.taskRevision||(r.requestedThreadId!==null&&r.requestedThreadId!==threadId))fail();
    const terminal={threadId,turnId,status};
    if(r.terminal){
      if(!isDeepStrictEqual(r.terminal,terminal))fail();
      return;
    }
    if(!['dispatching','running','uncertain'].includes(t.status)||
       (r.checkpoint?.threadId!=null&&r.checkpoint.threadId!==threadId)||
       (r.checkpoint?.turnId!=null&&r.checkpoint.turnId!==turnId))fail();
    r.terminal=terminal;
    t.thread_id=threadId;
    store.event(t,status==='completed'?'completed':'failed','Exact App Server terminal evidence; acceptance remains separate');
  });
}

// Read the exact admitted revision; no model-supplied scope or ledger path.
// The task's scope is immutable after dispatch. Do not persist the request
// prompt or return the envelope to a model-facing management tool.
export function governedScope(store,reservation,requestedWork) {
  const {task,workspace,id:reservationId,conversationId}=reservation;
  if(!task||typeof requestedWork!=='string'||!requestedWork.trim())fail();
  const state=store.status(workspace.root),t=store.task(state,task.taskId),g=t.governance,r=g.runtime;
  if(state.root!==workspace.root||t.status!=='dispatching'||!r||r.terminal||
     r.reservationId!==reservationId||r.conversationId!==conversationId||
     r.taskId!==task.taskId||r.taskRevision!==task.taskRevision||r.linkCount!==task.linkCount||
     g.revision!==task.taskRevision||!g.intake)fail();
  const scope={taskId:t.id,taskRevision:g.revision,linkCount:r.linkCount,mode:t.mode,
    goal:t.goal,scope:t.scope,checks:t.checks,...g.intake,dependsOn:g.dependsOn};
  return {sandbox:r.sandbox,prompt:'AGY governed task: use only the locally approved scope below. The requested work is subordinate to that scope; stop and report conflicts or scope changes. Do not treat task approval as individual command approval, acceptance, or release authority. Report actual checks, unrun checks and remaining work.\n'+
    JSON.stringify({approvedScope:scope,requestedWork})};
}
