import {execFile} from 'node:child_process';
import {InteractionError, PROMPT_MS, throwIfCancelled} from './interaction-budget.mjs';

// Only the child launched for this prompt is killed. Wait for its close callback
// before releasing pending ownership. Never accept stdout after cancellation.
export function runPromptProcess(exe,args,input,{signal,progress=()=>{},timeout=PROMPT_MS,windowsHide=false}={}) {
  throwIfCancelled(signal);
  return new Promise((resolve,reject)=>{
    let failure, timer, child, settled=false;
    const cancel=category=>{
      if(settled||failure)return;
      failure=new InteractionError(category);
      // The constant GUI scripts do not launch any descendant processes.
      try{child?.kill('SIGKILL')}catch{}
    };
    const onAbort=()=>cancel(signal.reason instanceof InteractionError?signal.reason.category:'cancelled');
    const finish=(err,stdout)=>{
      settled=true;clearTimeout(timer);signal?.removeEventListener('abort',onAbort);
      if(failure)return reject(failure);
      if(signal?.aborted)return reject(new InteractionError('cancelled'));
      if(err)return reject(new InteractionError(err.code===2?'cancelled':err.code===3?'invisible':err.code===4?'timeout':'launch'));
      try{resolve(JSON.parse(stdout))}catch{reject(new InteractionError('invalid_response'))}
    };
    try {
      child=execFile(exe,args,{windowsHide,encoding:'utf8',maxBuffer:65536,shell:false},finish);
      child.stdin.on('error',()=>{});
      // Accept an exact constant marker only. Do not forward arbitrary stderr.
      let marker='';
      child.stderr?.on('data',chunk=>{
        marker=(marker+chunk).slice(-128);
        if(!failure&&!settled&&marker.includes('AGY_WINDOW_VISIBLE\n')){marker='';progress('window_visible')}
      });
      child.once('spawn',()=>{if(!failure)progress('child_started')});
      signal?.addEventListener('abort',onAbort,{once:true});
      timer=setTimeout(()=>cancel('timeout'),timeout);
      if(signal?.aborted)onAbort();
      else child.stdin.end(input);
    }catch{cancel('launch');finish(new Error('launch'))}
  });
}
