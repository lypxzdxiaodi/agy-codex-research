import { randomUUID } from 'node:crypto';
import { InteractionError, categoryOf, PANEL_MS, throwIfCancelled } from './interaction-budget.mjs';
export const requestIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

// Single active control-plane request, never a Codex turn. Explicit cancel is
// a second best-effort path for hosts that do not forward MCP cancellation.
export class PanelInteraction {
  #active=null;
  #cancelled=new Map();
  constructor({deadline=PANEL_MS,now=()=>performance.now(),schedule=setTimeout,unschedule=clearTimeout,log=d=>console.error('[agy-panel]',JSON.stringify(d))}={}) {
    Object.assign(this,{deadline,now,schedule,unschedule,log});
  }
  #prune() {
    for(const [id,expiry] of this.#cancelled)if(expiry<=this.now())this.#cancelled.delete(id);
  }
  #record(state,stage,category) {
    state.stage=stage;
    const d={requestId:state.id,stage,elapsedMs:Math.max(0,Math.round(this.now()-state.started)),...(category?{category}:{})};
    try{this.log(d)}catch{}
  }
  status(id) {
    const s=this.#active;
    return {requestId:id,stage:s?.id===id?s.stage:'not_pending'};
  }
  cancel(id) {
    this.#prune();
    if(this.#active?.id===id){
      this.#cancelled.set(id,this.now()+this.deadline+10000);
      this.#active.controller.abort(new InteractionError('cancelled'));
      return {requestId:id,stage:'cancelling'};
    }
    if(this.#cancelled.size>=256)return {requestId:id,stage:'not_pending'};
    this.#cancelled.set(id,this.now()+this.deadline+10000);
    return {requestId:id,stage:'not_pending'};
  }
  progress(signal,stage) {
    const s=this.#active;
    if(s?.controller.signal===signal&&!signal.aborted&&['child_started','window_visible'].includes(stage))this.#record(s,stage);
  }
  async run(id,outer,action) {
    id=id??randomUUID();
    this.#prune();
    const state={id,started:this.now(),controller:new AbortController()};
    if(this.#active||this.#cancelled.has(id)){
      const category=this.#cancelled.has(id)?'cancelled':'busy';
      this.#record(state,'rejected',category);return {diagnostic:{requestId:id,category}};
    }
    this.#active=state;
    const signal=state.controller.signal;
    const abort=()=>state.controller.abort(new InteractionError('cancelled'));
    outer?.addEventListener('abort',abort,{once:true});
    const timer=this.schedule(()=>state.controller.abort(new InteractionError('timeout')),this.deadline);
    this.#record(state,'received');
    try {
      if(outer?.aborted)abort();
      throwIfCancelled(signal);
      const result=await action(signal);
      throwIfCancelled(signal);
      this.#record(state,'completed');
      return {result};
    }catch(error){
      const category=categoryOf(error,signal);
      this.#record(state,'rejected',category);
      return {diagnostic:{requestId:id,category}};
    }finally{
      this.unschedule(timer);outer?.removeEventListener('abort',abort);
      this.#active=null;
    }
  }
}
