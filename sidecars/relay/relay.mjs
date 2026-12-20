// Host-managed sidecar. No MCP execution, shell, model selection or user impersonation.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {SessionPolicy} from '../../research-governance/session-policy.mjs';
import {WorkspaceReservations} from '../../research-governance/workspace-reservations.mjs';
import {exactResult} from '../../research-governance/session-usage.mjs';
import {pending,claim,confirmDelivery,noticeText} from '../../research-governance/auto-flow.mjs';

const policy=new SessionPolicy(),store=new WorkspaceReservations(policy);
const config=JSON.parse(fs.readFileSync(new URL('../../mcp_config.json',import.meta.url),'utf8'));
const home=config.mcpServers.bridge.env?.CODEX_HOME||process.env.CODEX_HOME;
function binary(){
  const native=process.env.ANTIGRAVITY_AGENTAPI_EXE;
  if(native&&path.isAbsolute(native)&&fs.existsSync(native)){
    if(/^agentapi(\.exe)?$/i.test(path.basename(native)))return [native];
    if(/^language_server(\.exe)?$/i.test(path.basename(native)))return [native,'agentapi'];
  }
  if(process.platform!=='win32')return ['agentapi'];
  // Matching native executable behind the official agentapi.bat shim.
  return [path.join(os.homedir(),'AppData/Local/Programs/antigravity/resources/bin/language_server.exe'),'agentapi'];
}
const [exe,...args]=binary();
let beat=0;
function tick(){
  try{
    if(Date.now()-beat>15000){
      fs.mkdirSync(policy.base,{recursive:true,mode:0o700});
      fs.writeFileSync(path.join(policy.base,'relay-heartbeat'),String(Date.now()),{mode:0o600});
      beat=Date.now();
    }
    for(const id of pending(store.read(),Date.now())){
      const job=claim(store,id);
      if(!job)continue;
      let result=null;
      try{if(job.status==='completed')result=exactResult(home,job.thread,job.turn)}catch{}
      // Re-check immediately before sending. Never replay a claimed event after restart.
      const s=policy.read(id);
      if(s.mode!=='hybrid'||s.delivery!=='auto'||s.automation?.key!==job.key||
        s.automation.paused||s.automation.revision!==s.revision||store.read().active.some(r=>r.conversationId===id)){
        confirmDelivery(store,job,'unavailable');continue;
      }
      const r=spawnSync(exe,[...args,'send-message',id,noticeText(job,result)],{
        windowsHide:true,timeout:15000,maxBuffer:128*1024,stdio:['ignore','pipe','pipe']
      });
      confirmDelivery(store,job,r.status===0?'sent':'uncertain');
    }
  }catch{/* a busy store or ambiguous delivery never authorizes a retry of a claim */}
}
tick();setInterval(tick,2000);
