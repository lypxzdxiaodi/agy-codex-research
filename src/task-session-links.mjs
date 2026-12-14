// Staged control-plane association only; not an execution capability.
// Policy -> Store lock ordering. No ownership transfer or task transition.
import {isDeepStrictEqual} from 'node:util';
import {workspaceFor,workspacesConflict} from './canonical-workspace.mjs';
import {requireRevision} from './task-ledger-v2.mjs';

const fail=()=>{throw Error('Task session association denied or unavailable');};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const revision=v=>Number.isSafeInteger(v)&&v>=0;
const text=v=>typeof v==='string'&&v.trim().length>0&&v.length<=4000;
const thread=v=>v===null||(typeof v==='string'&&v.length>0&&v.length<=512&&!/[\s\0]/.test(v));
export class TaskSessionLinks {
  #pending=false;
  constructor(policy,reservations,store,presenter) {
    this.policy=policy;this.reservations=reservations;this.store=store;this.presenter=presenter;
  }
  async #confirm(prompt,decision,signal,action) {
    if(this.#pending||signal?.aborted||typeof this.presenter!=='function')fail();
    this.#pending=true;
    try {
      const result=await this.presenter(structuredClone(prompt));
      if(signal?.aborted||!exact(result,['decision'])||result.decision!==decision)fail();
      return action();
    } finally {this.#pending=false;}
  }
  async setEnabled(args,signal) {
    if(!exact(args,['conversationId','policyRevision','enabled'])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||typeof args.enabled!=='boolean')fail();
    const {conversationId,policyRevision,enabled}=args;
    const p=this.policy.read(conversationId);
    if(!p.observed||p.revision!==policyRevision||(enabled&&!p.cwd))fail();
    return this.#confirm({kind:'governance-opt-in',conversationId:p.id,cwd:p.cwd,policyRevision,enabled,
      scope:'Change optional task governance only. Does not change collaboration mode, start or stop work, or authorize execution.'},
      'change-governance',signal,()=>{
        const next=this.policy.setGovernanceEnabled(p.id,enabled,policyRevision);
        return {conversationId:next.id,policyRevision:next.revision,enabled:next.governanceEnabled===true,mode:next.mode};
      });
  }
  #workspace(p,policyRevision,threadId) {
    if(!p.observed||p.governanceEnabled!==true||p.revision!==policyRevision||!p.cwd)fail();
    const w=workspaceFor(p.cwd,p.cwd);
    const state=this.reservations.read();
    // An existing in-flight reservation has not been associated with this
    // task. Never retroactively claim it; require trusted reconciliation.
    if(state.active.some(r=>r.conversationId===p.id))fail();
    if(threadId!==null) {
      const owner=state.owners.find(o=>o.threadId===threadId&&o.conversationId===p.id);
      if(!owner||!isDeepStrictEqual(workspaceFor(p.cwd,owner.workspace.cwd),owner.workspace))fail();
    }
    return w;
  }
  async link(args,signal) {
    if(!exact(args,['conversationId','policyRevision','taskId','taskRevision','linkCount','threadId','checkpoint','evidence','remaining'])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||!revision(args.taskId)||args.taskId===0||
      !revision(args.taskRevision)||args.taskRevision===0||!revision(args.linkCount)||
      !thread(args.threadId)||!text(args.checkpoint)||!text(args.evidence)||!text(args.remaining))fail();
    const {conversationId,policyRevision,taskId,taskRevision,linkCount,threadId}=args;
    // Copy all untrusted input before awaiting confirmation.
    const notes={checkpoint:args.checkpoint.trim(),evidence:args.evidence.trim(),remaining:args.remaining.trim()};
    const p=this.policy.read(conversationId),w=this.#workspace(p,policyRevision,threadId);
    const snapshot=this.store.status(w.root);
    if(snapshot.root!==w.root)fail();
    const check=(s,t)=>{
      if(s.root!==w.root||!['planned','approved'].includes(t.status)||t.dispatch||t.thread_id||
        (t.governance.sessionLinks?.length??0)!==linkCount)fail();
      requireRevision(t,taskRevision);
    };
    const before=this.store.task(snapshot,taskId);check(snapshot,before);
    const prompt={kind:'governance-link',conversationId:p.id,policyRevision,workspace:w.root,threadId,
      taskId,taskRevision,linkCount,goal:before.goal,scope:before.scope,checks:before.checks,
      intake:before.governance.intake??null,previous:before.governance.sessionLinks?.at(-1)??null,
      ...notes,notice:'Associate this exact existing task with this observed conversation. Notes are user-confirmed declarations, not verified execution evidence. Any prior task approval is superseded; no thread transfer, launch, or new approval.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'link-task',signal,()=>{
      return this.policy.withReadLock(p.id,current=>{
        const verified=this.#workspace(current,policyRevision,threadId);
        if(!isDeepStrictEqual(w,verified))fail();
        return this.store.transaction(w.root,s=>{
          const t=this.store.task(s,taskId);check(s,t);
          if(!isDeepStrictEqual(t,before))fail();
          const link={conversationId:p.id,policyRevision,taskRevision,threadId,mode:current.mode,
            source:'local-confirmed-association',...notes,at:new Date().toISOString()};
          t.governance.sessionLinks??=[];
          // A handoff never carries execution authority into a different
          // association. Preserve the old approval as history, not a grant.
          if(t.governance.approval!==null){
            link.supersededApproval=t.governance.approval;
            t.governance.approval=null;
            this.store.event(t,'planned','Association changed; fresh approval required');
          }
          t.governance.sessionLinks.push(link);
          return {taskId,linkCount:t.governance.sessionLinks.length,link};
        });
      });
    });
  }
  // Only this separately confirmed path can create an association-bound
  // scope approval. The legacy CLI and MCP cannot provide this authority.
  async approve(args,signal) {
    if(!exact(args,['conversationId','policyRevision','taskId','taskRevision','linkCount'])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||!revision(args.taskId)||args.taskId===0||
      !revision(args.taskRevision)||args.taskRevision===0||!revision(args.linkCount)||args.linkCount===0)fail();
    const {conversationId,policyRevision,taskId,taskRevision,linkCount}=args;
    const p=this.policy.read(conversationId),w=this.#workspace(p,policyRevision,null);
    const check=(s,t)=>{
      const g=t.governance,link=g.sessionLinks?.at(-1);
      if(s.root!==w.root||t.status!=='planned'||t.dispatch||t.thread_id||g.approval!==null||
        !g.intake||!link||g.sessionLinks.length!==linkCount||link.conversationId!==p.id||
        link.taskRevision!==taskRevision)fail();
      requireRevision(t,taskRevision);
      return link;
    };
    const snapshot=this.store.status(w.root),before=this.store.task(snapshot,taskId);
    const link=check(snapshot,before);
    this.#workspace(p,policyRevision,link.threadId);
    const prompt={kind:'governance-approve-task',conversationId:p.id,policyRevision,workspace:w.root,
      taskId,taskRevision,linkCount,threadId:link.threadId,mode:before.mode,
      goal:before.goal,scope:before.scope,checks:before.checks,intake:before.governance.intake,
      dependsOn:before.governance.dependsOn,
      notice:'Approve this exact task scope and association only. Does not start a task, approve an individual command, accept results, or grant a release/commit.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'approve-task-scope',signal,()=>this.policy.withReadLock(p.id,current=>{
      if(!isDeepStrictEqual(w,this.#workspace(current,policyRevision,link.threadId)))fail();
      return this.store.transaction(w.root,s=>{
        const t=this.store.task(s,taskId);check(s,t);
        if(!isDeepStrictEqual(t,before))fail();
        const approval={revision:taskRevision,at:new Date().toISOString(),
          source:'local-confirmed-governance',conversationId:p.id,linkCount};
        t.governance.approval=approval;
        this.store.event(t,'approved','Exact local scope and association confirmation');
        return {taskId,approval};
      });
    }));
  }

  // A partial admission can strand a task intent before a reservation is
  // returned. No automatic retry or synthetic terminal evidence. Require a
  // distinct local decision and prove absence of any conflicting durable
  // reservation under the same lock as admission, both before and after it.
  async reconcileOrphan(args,signal) {
    if(!exact(args,['conversationId','policyRevision','taskId','taskRevision','linkCount','reservationId'])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||!revision(args.taskId)||args.taskId===0||
      !revision(args.taskRevision)||args.taskRevision===0||!revision(args.linkCount)||args.linkCount===0||
      typeof args.reservationId!=='string'||!uuid.test(args.reservationId))fail();
    const {conversationId,policyRevision,taskId,taskRevision,linkCount,reservationId}=args;
    // Recovery remains available in native mode and after governance opt-out.
    // The exact existing approval/link remains required, not the current toggle.
    const locked=(write,action)=>this.policy.withReadLock(conversationId,p=>{
      if(!p.observed||p.revision!==policyRevision||!p.cwd)fail();
      const w=workspaceFor(p.cwd,p.cwd);
      return this.reservations.withReadLock(rs=>{
        if(rs.active.some(r=>r.id===reservationId||r.conversationId===p.id||
          workspacesConflict(r.workspace,w)))fail();
        return this.store.transaction(w.root,s=>{
          const t=this.store.task(s,taskId),g=t.governance,r=g.runtime;
          if(s.root!==w.root||t.status!=='dispatching'||t.dispatch||t.thread_id!==undefined||
            g.acceptance!==null||!r||r.reservationId!==reservationId||r.conversationId!==p.id||
            r.taskId!==taskId||r.taskRevision!==taskRevision||r.linkCount!==linkCount||
            r.checkpoint!==undefined||r.terminal!==undefined||r.orphanCancellation!==undefined)fail();
          requireRevision(t,taskRevision);
          return action(w,t);
        },write);
      });
    });
    const before=locked(false,(workspace,task)=>({workspace,task}));
    const prompt={kind:'governance-orphan-cancel',conversationId,policyRevision,taskId,taskRevision,linkCount,
      reservationId,workspace:before.workspace,goal:before.task.goal,scope:before.task.scope,
      requestedThreadId:before.task.governance.runtime.requestedThreadId,
      requiresExternalWritersStopped:true,
      notice:'No conflicting durable reservation or turn checkpoint exists for this intent. This does not prove that no external process ran or no files changed. Personally verify that all external and descendant writers have stopped before cancelling this exact intent. Cancellation does not stop processes, fabricate a terminal result, approve execution, or satisfy dependencies. Register a separate follow-up task if needed.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'cancel-orphan',signal,()=>locked(true,(workspace,t)=>{
      if(!isDeepStrictEqual(workspace,before.workspace)||!isDeepStrictEqual(t,before.task))fail();
      const orphanCancellation={source:'local-confirmed-orphan-reconciliation',policyRevision,
        userConfirmedWritersStopped:true,at:new Date().toISOString()};
      t.governance.runtime.orphanCancellation=orphanCancellation;
      this.store.event(t,'cancelled','Local orphan-intent reconciliation; no terminal or acceptance evidence');
      return {taskId,reservationId,status:t.status,orphanCancellation};
    }));
  }
}
