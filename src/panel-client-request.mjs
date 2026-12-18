import { CLIENT_MS, categories, InteractionError } from './interaction-budget.mjs';

// Single request instance per panel action. Ignore late replies after abort even
// if the host never forwards MCP cancellation. No browser storage or auto consent.
function newRequestId(){
  // getRandomValues remains available to sandboxed frames without randomUUID.
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const h=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
export class PanelClientRequest {
  // Window timers reject a PanelClientRequest receiver in browser frames.
  constructor(call,{id=newRequestId,now=()=>performance.now(),
    schedule=(fn,ms)=>setTimeout(fn,ms),unschedule=handle=>clearTimeout(handle),
    deadline=CLIENT_MS,onStage=()=>{}}={}) {
    Object.assign(this,{call,id,now,schedule,unschedule,deadline,onStage});
    this.current=null;
  }
  async run(name,args) {
    if(this.current)throw new InteractionError('busy');
    const token={requestId:this.id(),controller:new AbortController(),started:this.now()};
    this.current=token;
    const signal=token.controller.signal;
    let rejectAbort;
    const aborted=new Promise((_,reject)=>{rejectAbort=()=>reject(signal.reason??new InteractionError('cancelled'));});
    signal.addEventListener('abort',rejectAbort,{once:true});
    let timer,pollTimer;
    const poll=async()=>{
      try {
        const r=await this.call('panel_request_state',{requestId:token.requestId},{signal,timeout:1500});
        if(this.current!==token||signal.aborted)return;
        const state=r?.structuredContent;
        if(state?.requestId===token.requestId&&['received','child_started','window_visible'].includes(state.stage)){
          this.onStage(state.stage);
          if(state.stage==='window_visible')return;
        }
      }catch{/* Host may serialize or not support concurrent app tool requests. */}
      if(this.current===token&&!signal.aborted)pollTimer=this.schedule(poll,2500);
    };
    try{
      timer=this.schedule(()=>this.cancel('timeout'),this.deadline);
      this.onStage('sent');
      pollTimer=this.schedule(poll,1000);
      const response=await Promise.race([this.call(name,{...args,requestId:token.requestId},{signal,timeout:this.deadline}),aborted]);
      if(signal.aborted||this.current!==token)throw new InteractionError('cancelled');
      const diagnostic=response?.structuredContent?.diagnostic;
      if(response?.isError){
        if(diagnostic?.requestId===token.requestId&&categories.has(diagnostic.category))throw new InteractionError(diagnostic.category);
        throw new InteractionError('denied');
      }
      if(!response?.structuredContent||typeof response.structuredContent!=='object')throw new InteractionError('invalid_response');
      if(name==='panel_list'||name==='panel_history'){
        const result={...response.structuredContent};
        if(response._meta?.titles)result.titles=response._meta.titles;
        if(response._meta?.usageView)result.usageView=response._meta.usageView;
        if(name==='panel_history')result.openings=response._meta?.openings??{};
        return result;
      }
      if(name==='panel_prepare'&&args.action==='preview')return {...response.structuredContent,excerpts:response._meta?.excerpts};
      return response.structuredContent;
    }catch(error){
      if(signal.aborted)throw signal.reason;
      if(error instanceof InteractionError)throw error;
      if(error?.code===-32001){this.cancel('timeout');throw new InteractionError('timeout')}
      throw new InteractionError('unavailable');
    }finally{
      if(this.current===token)this.current=null;
      signal.removeEventListener('abort',rejectAbort);
      if(timer!==undefined)this.unschedule(timer);
      if(pollTimer!==undefined)this.unschedule(pollTimer);
      // Cancel any outstanding non-mutating status poll, too.
      if(!signal.aborted)token.controller.abort(new InteractionError('cancelled'));
    }
  }
  cancel(category='cancelled') {
    const token=this.current;
    if(!token||token.controller.signal.aborted)return;
    // Separate best-effort cancellation even when the host drops protocol
    // notifications. Never interpret acknowledgement as rollback of a committed mutation.
    try{void Promise.resolve(this.call('panel_cancel_request',{requestId:token.requestId},{timeout:3000})).catch(()=>{})}catch{}
    token.controller.abort(new InteractionError(category));
  }
}
