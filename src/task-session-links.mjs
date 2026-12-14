// Staged control-plane association only; not an execution capability.
// Policy -> Store lock ordering. No ownership transfer or task transition.
import {isDeepStrictEqual} from 'node:util';
import {workspaceFor} from './canonical-workspace.mjs';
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
      ...notes,notice:'Associate this exact existing task with this observed conversation. Notes are user-confirmed declarations, not verified execution evidence. No thread transfer, launch, or approval.'};
    if(Buffer.byteLength(JSON.stringify(prompt))>32768)fail();
    return this.#confirm(prompt,'link-task',signal,()=>{
      let result;
      this.policy.mutate(p.id,current=>{
        const verified=this.#workspace(current,policyRevision,threadId);
        if(!isDeepStrictEqual(w,verified))fail();
        result=this.store.transaction(w.root,s=>{
          const t=this.store.task(s,taskId);check(s,t);
          if(!isDeepStrictEqual(t,before))fail();
          const link={conversationId:p.id,policyRevision,taskRevision,threadId,mode:current.mode,
            source:'local-confirmed-association',...notes,at:new Date().toISOString()};
          t.governance.sessionLinks??=[];
          t.governance.sessionLinks.push(link);
          return {taskId,linkCount:t.governance.sessionLinks.length,link};
        });
        return current;
      });
      return result;
    });
  }
}
