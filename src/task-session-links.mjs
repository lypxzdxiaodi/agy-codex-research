// Local-confirmed control-plane task management; not an execution capability.
// Policy -> Store lock ordering. No ownership transfer or task transition.
import {isDeepStrictEqual} from 'node:util';
import {workspaceFor,workspacesConflict} from './canonical-workspace.mjs';
import {requireRevision,requireDependencies} from './task-ledger-v2.mjs';

import { InteractionError, throwIfCancelled } from './interaction-budget.mjs';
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
    throwIfCancelled(signal);
    if(this.#pending)throw new InteractionError('busy');
    if(typeof this.presenter!=='function')throw new InteractionError('launch');
    this.#pending=true;
    try {
      const result=await this.presenter(structuredClone(prompt),signal);
      throwIfCancelled(signal);
      if(!exact(result,['decision']))throw new InteractionError('invalid_response');
      if(result.decision!==decision)throw new InteractionError(result.decision==='cancel'?'cancelled':'denied');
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
  #observedWorkspace(p,policyRevision) {
    if(!p.observed||p.revision!==policyRevision||!p.cwd)fail();
    return workspaceFor(p.cwd,p.cwd);
  }
  async listTasks(args,signal) {
    if(!exact(args,['conversationId','policyRevision'])||typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||!revision(args.policyRevision))fail();
    const {conversationId,policyRevision}=args;
    const p=this.policy.read(conversationId),w=this.#observedWorkspace(p,policyRevision);
    return this.#confirm({kind:'governance-list',conversationId,policyRevision,workspace:w.root,
      scope:'View bounded task summaries for this exact observed project, including summaries of other tasks in the same project. The client may disclose this information to its model or logs. No raw history or execution authority.'},'view-tasks',signal,()=>this.policy.withReadLock(conversationId,current=>{
      if(!isDeepStrictEqual(w,this.#observedWorkspace(current,policyRevision)))fail();
      const s=this.store.status(w.root);
      if(s.root!==w.root||s.tasks.length>200)fail();
      const tasks=s.tasks.map(t=>{
        const g=t.governance,links=g.sessionLinks??[],last=links.at(-1);
        if(typeof t.goal!=='string'||typeof t.lane!=='string'||!['write','review'].includes(t.mode))fail();
        return {taskId:t.id,taskRevision:g.revision,linkCount:links.length,lane:t.lane.slice(0,64),goal:t.goal.slice(0,240),
          status:t.status,mode:t.mode,dependsOn:[...g.dependsOn],association:last?(last.conversationId===conversationId?'selected':'other'):'none',
          approvedForSelected:g.approval?.source==='local-confirmed-governance'&&g.approval.conversationId===conversationId&&g.approval.revision===g.revision&&g.approval.linkCount===links.length};
      });
      const result={conversationId,policyRevision,workspace:w.root,sequence:s.sequence,tasks};
      if(Buffer.byteLength(JSON.stringify(result))>131072)fail();
      return result;
    }));
  }
  // Read one exact current brief, never raw history. Other conversations'
  // identity, thread, notes and runtime evidence are not returned.
  async taskDetail(args,signal) {
    if(!exact(args,['conversationId','policyRevision','taskId','taskRevision','linkCount'])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||!revision(args.taskId)||args.taskId===0||
      !revision(args.taskRevision)||args.taskRevision===0||!revision(args.linkCount))fail();
    const {conversationId,policyRevision,taskId,taskRevision,linkCount}=args;
    const p=this.policy.read(conversationId),w=this.#observedWorkspace(p,policyRevision);
    const read=()=>{
      const state=this.store.status(w.root),t=this.store.task(state,taskId),g=t.governance;
      if(state.root!==w.root||(g.sessionLinks?.length??0)!==linkCount)fail();
      requireRevision(t,taskRevision);
      return t;
    };
    const before=read();
    return this.#confirm({kind:'governance-detail',conversationId,policyRevision,workspace:w.root,taskId,taskRevision,linkCount,
      scope:'Disclose the current task brief and selected-conversation checkpoint, if any. The host or model may see it. No approval or execution.'},
      'view-task-detail',signal,()=>this.policy.withReadLock(conversationId,current=>{
        if(!isDeepStrictEqual(w,this.#observedWorkspace(current,policyRevision)))fail();
        const t=read(),g=t.governance,link=g.sessionLinks?.at(-1),r=g.runtime;
        if(!isDeepStrictEqual(t,before))fail();
        const own=link?.conversationId===conversationId;
        const ownRuntime=r?.conversationId===conversationId;
        const result={conversationId,policyRevision,taskId,taskRevision,linkCount,status:t.status,lane:t.lane,mode:t.mode,
          goal:t.goal,scope:t.scope,checks:t.checks,intake:g.intake??null,dependsOn:[...g.dependsOn],archivedFrom:g.archivedFrom,
          association:link?(own?'selected':'other'):'none',
          link:own?{taskRevision:link.taskRevision,threadId:link.threadId,checkpoint:link.checkpoint,evidence:link.evidence,remaining:link.remaining}:null,
          approvedForSelected:own&&g.approval?.source==='local-confirmed-governance'&&g.approval.revision===taskRevision&&g.approval.linkCount===linkCount,
          runtime:ownRuntime?{reservationId:r.reservationId,checkpoint:r.checkpoint??null,modelEvidence:r.modelEvidence??null,
            terminal:r.terminal?{threadId:r.terminal.threadId,turnId:r.terminal.turnId,status:r.terminal.status}:null,
            orphanCancelled:!!r.orphanCancellation}:null};
        if(Buffer.byteLength(JSON.stringify(result))>131072)fail();
        return result;
      }));
  }
  async planTask(args,signal) {
    const fields=['goal','scope','checks','outOfScope','allowedOperations','stopConditions'];
    if(!exact(args,['conversationId','policyRevision','sequence','lane','mode','dependsOn',...fields])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||!revision(args.policyRevision)||!revision(args.sequence)||
      typeof args.lane!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(args.lane)||Object.hasOwn(Object.prototype,args.lane)||args.lane==='prototype'||
      !['write','review'].includes(args.mode)||!fields.every(k=>text(args[k]))||
      !Array.isArray(args.dependsOn)||args.dependsOn.length>200||args.dependsOn.some(n=>!Number.isSafeInteger(n)||n<=0)||
      new Set(args.dependsOn).size!==args.dependsOn.length)fail();
    const {conversationId,policyRevision,sequence,lane,mode}=args;
    const brief={mode,dependsOn:[...args.dependsOn],...Object.fromEntries(fields.map(k=>[k,args[k].trim()]))};
    const p=this.policy.read(conversationId),w=this.#observedWorkspace(p,policyRevision);
    if(p.governanceEnabled!==true)fail();
    const snapshot=this.store.status(w.root);
    if(snapshot.root!==w.root||snapshot.sequence!==sequence||snapshot.tasks.length>=200||
      brief.dependsOn.some(id=>!snapshot.tasks.some(t=>t.id===id)))fail();
    const prompt={kind:'governance-plan',conversationId,policyRevision,workspace:w.root,sequence,lane,brief,
      scope:'Register a new planned task with this exact brief. This does not associate, approve, start, stop or accept any task.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'register-task',signal,()=>this.policy.withReadLock(conversationId,current=>{
      if(current.governanceEnabled!==true||!isDeepStrictEqual(w,this.#observedWorkspace(current,policyRevision)))fail();
      const t=this.store.plan(w.root,lane,brief,{root:w.root,sequence});
      return {conversationId,policyRevision,taskId:t.id,taskRevision:t.governance.revision,linkCount:0,status:t.status};
    }));
  }
  async reviseTask(args,signal) {
    const fields=['goal','scope','checks','outOfScope','allowedOperations','stopConditions','reason'];
    if(!exact(args,['conversationId','policyRevision','taskId','taskRevision','linkCount','dependsOn',...fields])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||!revision(args.taskId)||args.taskId===0||
      !revision(args.taskRevision)||args.taskRevision===0||!revision(args.linkCount)||
      !fields.every(k=>text(args[k]))||!Array.isArray(args.dependsOn)||args.dependsOn.length>200||
      args.dependsOn.some(n=>!Number.isSafeInteger(n)||n<=0||n===args.taskId)||
      new Set(args.dependsOn).size!==args.dependsOn.length)fail();
    const {conversationId,policyRevision,taskId,taskRevision,linkCount}=args;
    const brief={dependsOn:[...args.dependsOn],...Object.fromEntries(fields.map(k=>[k,args[k].trim()]))};
    const p=this.policy.read(conversationId),w=this.#workspace(p,policyRevision,null);
    const state=this.store.status(w.root),before=this.store.task(state,taskId),g=before.governance;
    if(state.root!==w.root||!['planned','approved'].includes(before.status)||before.dispatch||before.thread_id||g.runtime||
      (g.sessionLinks?.length??0)!==linkCount||brief.dependsOn.some(id=>!state.tasks.some(t=>t.id===id)))fail();
    requireRevision(before,taskRevision);
    const prompt={kind:'governance-revise',conversationId,policyRevision,workspace:w.root,taskId,taskRevision,linkCount,
      previous:{goal:before.goal,scope:before.scope,checks:before.checks,intake:g.intake??null,dependsOn:g.dependsOn},
      revised:brief,scope:'Replace only this undispatched task scope. Preserve task ID and history; invalidate prior approval and require a fresh association and approval for the new revision. No execution or acceptance.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'revise-task-scope',signal,()=>this.policy.withReadLock(conversationId,current=>{
      if(!isDeepStrictEqual(w,this.#workspace(current,policyRevision,null)))fail();
      const t=this.store.revise(w.root,taskId,taskRevision,brief,{root:w.root,task:before});
      return {conversationId,policyRevision,taskId,taskRevision:t.governance.revision,linkCount,status:t.status};
    }));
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

  // Archive a settled task as its existing outcome, never as acceptance.
  // Require the current observed project and exact selected association.
  async archiveTask(args,signal) {
    if(!exact(args,['conversationId','policyRevision','taskId','taskRevision','linkCount','summary'])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||!revision(args.taskId)||args.taskId===0||
      !revision(args.taskRevision)||args.taskRevision===0||!revision(args.linkCount)||args.linkCount===0||
      !text(args.summary))fail();
    const {conversationId,policyRevision,taskId,taskRevision,linkCount}=args;
    const summary=args.summary.trim();
    const locked=(write,action)=>this.policy.withReadLock(conversationId,p=>{
      const w=this.#observedWorkspace(p,policyRevision);
      return this.reservations.withReadLock(rs=>{
        if(rs.active.some(r=>r.conversationId===p.id||workspacesConflict(r.workspace,w)))fail();
        return this.store.transaction(w.root,s=>{
          const t=this.store.task(s,taskId),g=t.governance,link=g.sessionLinks?.at(-1);
          if(s.root!==w.root||!['accepted','failed','cancelled'].includes(t.status)||
            g.archivedFrom!==null||g.sessionLinks?.length!==linkCount||link?.conversationId!==p.id||
            link.taskRevision!==taskRevision||(g.runtime&&g.runtime.conversationId!==p.id))fail();
          requireRevision(t,taskRevision);
          return action(w,t);
        },write);
      });
    });
    const before=locked(false,(workspace,task)=>({workspace,task}));
    const prompt={kind:'governance-archive',conversationId,policyRevision,taskId,taskRevision,linkCount,
      workspace:before.workspace,goal:before.task.goal,scope:before.task.scope,
      outcome:before.task.status,summary,
      notice:'Archive this exact settled task with its existing outcome. Does not accept a failed or cancelled task, change evidence, archive any host conversation, start or stop work, or release a reservation.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'archive-task',signal,()=>locked(true,(workspace,t)=>{
      if(!isDeepStrictEqual(workspace,before.workspace)||!isDeepStrictEqual(t,before.task))fail();
      t.governance.archivedFrom=t.status;
      this.store.event(t,'archived',summary);
      return {taskId,taskRevision,linkCount,status:t.status,archivedFrom:t.governance.archivedFrom};
    }));
  }

  // Terminal RPC evidence is not proof that acceptance checks passed. Only a
  // separate explicit local evaluation may accept the exact settled task.
  async accept(args,signal) {
    if(!exact(args,['conversationId','policyRevision','taskId','taskRevision','linkCount','reservationId','threadId','turnId','evaluation'])||
      typeof args.conversationId!=='string'||!uuid.test(args.conversationId)||
      !revision(args.policyRevision)||!revision(args.taskId)||args.taskId===0||
      !revision(args.taskRevision)||args.taskRevision===0||!revision(args.linkCount)||args.linkCount===0||
      typeof args.reservationId!=='string'||!uuid.test(args.reservationId)||
      !thread(args.threadId)||args.threadId===null||!thread(args.turnId)||args.turnId===null||
      !text(args.evaluation))fail();
    const {conversationId,policyRevision,taskId,taskRevision,linkCount,reservationId,threadId,turnId}=args;
    const evaluation=args.evaluation.trim();
    const locked=(write,action)=>this.policy.withReadLock(conversationId,p=>{
      if(!p.observed||p.revision!==policyRevision||!p.cwd)fail();
      const w=workspaceFor(p.cwd,p.cwd);
      return this.reservations.withReadLock(rs=>{
        if(rs.active.some(r=>r.id===reservationId||r.conversationId===p.id||workspacesConflict(r.workspace,w)))fail();
        const owner=rs.owners.find(o=>o.conversationId===p.id&&o.threadId===threadId);
        if(!owner||owner.workspace.root!==w.root||
          !isDeepStrictEqual(workspaceFor(p.cwd,owner.workspace.cwd),owner.workspace))fail();
        return this.store.transaction(w.root,s=>{
          const t=this.store.task(s,taskId),g=t.governance,r=g.runtime;
          if(s.root!==w.root||t.status!=='completed'||g.acceptance!==null||
            !r||r.reservationId!==reservationId||r.conversationId!==p.id||
            r.taskId!==taskId||r.taskRevision!==taskRevision||r.linkCount!==linkCount||
            r.terminal?.status!=='completed'||r.terminal.threadId!==threadId||
            r.terminal.turnId!==turnId||t.thread_id!==threadId)fail();
          requireRevision(t,taskRevision);
          requireDependencies(s,t);
          const dependencies=g.dependsOn.map(id=>{
            const d=this.store.task(s,id);
            return {id,revision:d.governance.revision,acceptance:d.governance.acceptance};
          });
          return action(w,t,dependencies);
        },write);
      });
    });
    const before=locked(false,(workspace,task,dependencies)=>({workspace,task,dependencies}));
    const prompt={kind:'governance-accept-task',conversationId,policyRevision,taskId,taskRevision,linkCount,
      reservationId,threadId,turnId,workspace:before.workspace,goal:before.task.goal,scope:before.task.scope,
      checks:before.task.checks,intake:before.task.governance.intake,dependencies:before.dependencies,
      terminal:before.task.governance.runtime.terminal,evaluation,
      notice:'A completed turn only proves terminal status, not successful checks. Personally verify the approved acceptance criteria, actual artifacts and checks; confirm the displayed evaluation is accurate and all required checks passed. If any check failed, is unrun or unknown, cancel this dialog. This is human attestation, not automated test or release evidence.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'accept-task-result',signal,()=>locked(true,(workspace,t,dependencies)=>{
      if(!isDeepStrictEqual(workspace,before.workspace)||!isDeepStrictEqual(t,before.task)||
        !isDeepStrictEqual(dependencies,before.dependencies))fail();
      const acceptance={revision:taskRevision,at:new Date().toISOString(),
        source:'local-confirmed-runtime-acceptance',conversationId,policyRevision,linkCount,
        reservationId,threadId,turnId,evaluation,dependencies};
      t.governance.acceptance=acceptance;
      this.store.event(t,'accepted','Human-confirmed evaluation of exact settled runtime result');
      return {taskId,status:t.status,acceptance};
    }));
  }
}
