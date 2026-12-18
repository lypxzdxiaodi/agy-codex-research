import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

const execute=promisify(execFile);
const percent=n=>typeof n==='number'&&n>=0&&n<=100&&Number.isFinite(n);
const cleanReset=n=>Number.isFinite(n)&&n>0&&n<1e14?n:null;
export function codexWindows(data){
  const row=data?.rateLimitsByLimitId?.codex??data?.rateLimits;
  if(!row||row.limitId&&row.limitId!=='codex')return [];
  return [row.primary,row.secondary].filter(x=>x&&percent(x.usedPercent)&&
    Number.isSafeInteger(x.windowDurationMins)&&x.windowDurationMins>0).map(x=>({
      minutes:x.windowDurationMins,used:x.usedPercent,reset:cleanReset(x.resetsAt*1000)
    }));
}
export async function readCodexWindows(makeApp){
  const app=makeApp();
  try{return codexWindows(await app.call('account/rateLimits/read',{},18000))}
  finally{await app.close()}
}
export function googleWindows(data){
  const windows=[];
  const groups=data?.command?.data?.groups;
  if(!Array.isArray(groups))return [];
  for(const group of groups){
    if(!/^Gemini(?:[ .-][a-zA-Z0-9 .()-]{1,48})?$/i.test(group?.name)||!Array.isArray(group.buckets))continue;
    for(const bucket of group.buckets){
      const minutes=bucket?.window==='weekly'?10080:bucket?.window==='5h'?300:null;
      const left=bucket?.remaining_fraction;
      if(!minutes||!Number.isFinite(left)||left<0||left>1)continue;
      windows.push({group:group.name,minutes,used:Math.round((1-left)*10000)/100,reset:cleanReset(Date.parse(bucket.reset_time))});
    }
  }
  return windows.slice(0,12);
}
export async function readGoogleWindows(){
  const exe=process.env.AGY_RESEARCH_USAGE_BIN||path.join(os.homedir(),process.platform==='win32'?'AppData/Local/AGY-Codex/google-cli/agy.exe':'.local/bin/agy');
  if(!path.isAbsolute(exe)||!fs.lstatSync(exe).isFile())return [];
  // Fixed arguments and a trusted directory. Never inherit the Codex account
  // credentials or select an API key from a workspace.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
    /^(path|home|userprofile|localappdata|appdata|systemroot|temp|tmp|lang|https?_proxy|no_proxy|all_proxy|homedrive|homepath)$/i.test(k)));
  const {stdout}=await execute(exe,['usage','--json'],{
    env,cwd:os.homedir(),shell:false,windowsHide:true,timeout:16000,maxBuffer:256*1024
  });
  return googleWindows(JSON.parse(stdout));
}

// Overlapping clicks share one pair of lookups. No polling or inference.
// Expired values remain visibly stale for at most 15 minutes on errors.
export function quotaReader(google,codex,clock=Date.now){
  let pending=null,previous={},last=null;
  async function load(name,reader){
    try{
      const windows=await reader();
      if(windows.length)return previous[name]={at:clock(),windows,stale:false};
    }catch{/* never report provider details */}
    const old=previous[name];
    return old&&clock()-old.at<900000?{...old,stale:true}:null;
  }
  return async()=>{
    if(last&&clock()-last.at<15000)return last;
    if(!pending)pending=Promise.all([load('gemini',google),load('codex',codex)])
      .then(([gemini,codex])=>last={at:clock(),gemini,codex}).finally(()=>{pending=null});
    return pending;
  };
}
