// Read-only aggregates. Never include prompts, paths, thread IDs or raw errors.
import fs from 'node:fs';
import path from 'node:path';
import {transcriptLocation} from './gemini-history.mjs';

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=1e12;
const day=ms=>{const d=new Date(ms);return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000};
const totals=()=>({input:0,cached:0,output:0,requests:0});
function meter(){
  return {session:totals(),today:totals(),week:totals(),trend:Array(7).fill(0),partial:false};
}
function add(m,now,stamp,input,cached,output){
  if(![input,cached,output].every(valid)){m.partial=true;return}
  const age=day(now)-day(Date.parse(stamp));
  const buckets=[m.session];
  if(!Number.isInteger(age)||age<0)m.partial=true;
  if(age>=0&&age<7){
    buckets.push(m.week);m.trend[6-age]+=output;
    if(age===0)buckets.push(m.today);
  }
  for(const b of buckets){
    if(![b.input+input,b.cached+cached,b.output+output].every(Number.isSafeInteger)){m.partial=true;continue}
    b.requests++;b.input+=input;b.cached+=cached;b.output+=output;
  }
}
// Bound both work and memory. Never return a truncated count as a full total.
function scan(file,st,budget,m,onRow){
  if(!st.isFile()||st.nlink!==1n||budget.left<=0){m.partial=true;return}
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const actual=fs.fstatSync(fd,{bigint:true});
    if(actual.dev!==st.dev||actual.ino!==st.ino||actual.nlink!==1n||!actual.isFile()){m.partial=true;return}
    const end=Number(actual.size);
    let offset=Math.max(0,end-budget.left),skip=offset>0,line='';
    if(skip)m.partial=true;
    const buf=Buffer.alloc(128*1024);
    while(offset<end){
      const n=fs.readSync(fd,buf,0,Math.min(buf.length,end-offset),offset);
      if(!n){m.partial=true;break}
      offset+=n;budget.left-=n;
      // JSON punctuation and usage fields are ASCII. Preserve multibyte splits.
      const chunks=buf.toString('latin1',0,n).split('\n');
      for(let i=0;i<chunks.length;i++){
        if(!skip)line+=chunks[i];
        if(line.length>2*1024*1024){skip=true;line='';m.partial=true}
        if(i===chunks.length-1&&offset<end)break;
        if(!skip&&line.trim()){
          try{onRow(JSON.parse(line))}catch{m.partial=true}
        }
        skip=false;line='';
      }
    }
  }finally{fs.closeSync(fd)}
}
function gemini(root,id,now){
  const m=meter(),seen=new Set();
  m.coldToday={requests:0,input:0};
  let rejected=false;
  try{
    const {file,stat}=transcriptLocation(root,id);
    scan(file,stat,{left:32*1024*1024},m,r=>{
      if(r.type==='GENERIC'&&typeof r.content==='string'&&r.content.includes('Codex session authorization unavailable.'))rejected=true;
      if(r.type!=='PLANNER_RESPONSE'||r.source!=='MODEL'||r.status!=='DONE'||!/^gemini[-.]/i.test(r.model))return;
      if(!valid(r.step_index)){m.partial=true;return}
      // Antigravity can reuse step numbers after retrying a branch.
      const key=JSON.stringify([r.step_index,r.created_at,r.model,r.input_tokens,r.cache_read_tokens??0,r.output_tokens]);
      if(seen.has(key))return;
      seen.add(key);
      if(valid(r.input_tokens)&&valid(r.output_tokens)&&r.cache_read_tokens===0&&day(now)===day(Date.parse(r.created_at))){
        m.coldToday.requests++;m.coldToday.input+=r.input_tokens;
      }
      add(m,now,r.created_at,r.input_tokens,r.cache_read_tokens??0,r.output_tokens);
    });
  }catch{m.partial=true}
  return {m,rejected};
}
// Walk only the isolated CLI's dated directories. Never open a rollout
// unless its exact UUID belongs to the selected conversation's ledger.
function ownedFiles(root,ids){
  const found=new Map();
  let count=0;
  function visit(dir,depth){
    if(!fs.lstatSync(dir).isDirectory())return;
    for(const e of fs.readdirSync(dir,{withFileTypes:true})){
      if(++count>25000)throw Error('History too large');
      if(depth<3){
        if(e.isDirectory()&&(depth===0?/^\d{4}$/:/^\d{2}$/).test(e.name))visit(path.join(dir,e.name),depth+1);
      }else if(e.isFile()&&/^rollout-.*-[a-f0-9-]{36}\.jsonl$/i.test(e.name)){
        const id=e.name.slice(-42,-6);
        if(ids.has(id))found.set(id,found.has(id)?null:path.join(dir,e.name));
      }
    }
  }
  visit(root,0);
  return found;
}
// Called only for an already claimed event. Never substitute a different or latest turn.
export function exactResult(home,thread,turn){
  if(!home||!path.isAbsolute(home)||!uuid.test(thread)||!uuid.test(turn)||
     !fs.lstatSync(home).isDirectory())return null;
  const file=ownedFiles(path.join(home,'sessions'),new Set([thread])).get(thread);
  if(!file)return null;
  let verified=false,result=null;
  const state={partial:false};
  scan(file,fs.lstatSync(file,{bigint:true}),{left:48*1024*1024},state,r=>{
    const p=r.payload;
    if(r.type==='session_meta'){
      if(verified||p?.id!==thread)throw Error('Wrong session');
      verified=true;
    }
    if(verified&&r.type==='event_msg'&&p?.type==='task_complete'&&p.turn_id===turn&&typeof p.last_agent_message==='string')
      result=Buffer.from(p.last_agent_message,'latin1').toString('utf8');
  });
  return state.partial?null:result;
}
function codex(home,owners,now){
  const m=meter(),budget={left:48*1024*1024};
  let terminal=null,last=0;
  if(!owners.length)return {m,terminal};
  try{
    if(!home||!path.isAbsolute(home)||!fs.lstatSync(home).isDirectory())throw Error('No dedicated home');
    const ids=new Set(owners.map(o=>o.threadId).filter(id=>uuid.test(id)));
    const files=ownedFiles(path.join(home,'sessions'),ids);
    if(ids.size!==owners.length)m.partial=true;
    for(const id of ids){
      const file=files.get(id);
      if(!file){m.partial=true;continue}
      let verified=false;
      const seen=new Set();
      scan(file,fs.lstatSync(file,{bigint:true}),budget,m,r=>{
        const p=r.payload;
        if(r.type==='session_meta')verified=p?.id===id;
        if(r.type==='token_usage_record'&&p?.thread_id===id){
          const u=p.usage;
          if(!u||typeof p.response_id!=='string'||!p.response_id||u.cached_input_tokens>u.input_tokens){m.partial=true;return}
          if(seen.has(p.response_id))return;
          seen.add(p.response_id);
          add(m,now,r.timestamp,u.input_tokens,u.cached_input_tokens??0,u.output_tokens);
        }
        if(verified&&r.type==='event_msg'&&['task_complete','task_aborted'].includes(p?.type)&&Date.parse(r.timestamp)>last){
          last=Date.parse(r.timestamp);terminal=p.type==='task_complete'?'completed':'aborted';
        }
      });
      if(!seen.size)m.partial=true;
    }
  }catch{m.partial=true}
  return {m,terminal,last};
}
export function sessionUsage(policy,reservations,id,home,now=Date.now()){
  const s=policy.read(id),ledger=reservations.read();
  const owners=ledger.owners.filter(o=>o.conversationId===s.id);
  const active=ledger.active.find(r=>r.conversationId===s.id);
  const g=gemini(policy.brain,s.id,now),c=codex(home,owners,now);
  const receipt=s.dispatchReceipts?.at(-1);
  const recovery=ledger.lastRecovery?.[s.id];
  const recovered=recovery&&recovery.at>(c.last??0)&&recovery.at>(s.lastDispatchAt??0);
  const status=active?.uncertain?'uncertain':active?.turnId?'running':active?'starting':
    recovered?'reconciled':
    receipt?.consumed===false?(receipt.expires>now?'authorizing':g.rejected?'denied':'unconfirmed'):
    c.terminal??(owners.length?'owned':g.rejected?'denied':'none');
  return {at:now,gemini:g.m,codex:c.m,status,threads:owners.length};
}

// Separate, explicit direct-panel read. Never include result text in usage snapshots.
export function latestReport(reservations,id,home){
  const ledger=reservations.read();
  if(ledger.active.some(a=>a.conversationId===id))throw Error('Task active');
  const ids=new Set(ledger.owners.filter(o=>o.conversationId===id).map(o=>o.threadId));
  if(!home||!path.isAbsolute(home)||!fs.lstatSync(home).isDirectory()||!ids.size||
     [...ids].some(t=>!uuid.test(t)))throw Error('No trusted thread');
  const files=ownedFiles(path.join(home,'sessions'),ids);
  const budget={left:48*1024*1024},meter={partial:false};
  let latest=null;
  for(const thread of ids){
    const file=files.get(thread);
    if(!file)throw Error('Missing thread');
    let verified=false;
    scan(file,fs.lstatSync(file,{bigint:true}),budget,meter,r=>{
      const p=r.payload;
      if(r.type==='session_meta'){
        if(p?.id!==thread)throw Error('Wrong thread');
        verified=true;
      }
      if(r.type!=='event_msg'||!['task_started','task_complete','task_aborted'].includes(p?.type))return;
      const at=Date.parse(r.timestamp);
      if(!verified||!Number.isFinite(at))throw Error('Unverified event');
      if(latest&&at<latest.at)return;
      const text=p.type==='task_complete'&&typeof p.last_agent_message==='string'
        ?Buffer.from(p.last_agent_message,'latin1').toString('utf8'):'';
      latest={at,text:text.slice(0,3200),truncated:text.length>3200};
    });
    if(!verified||meter.partial)throw Error('Incomplete history');
  }
  if(!latest?.text||reservations.read().active.some(a=>a.conversationId===id))throw Error('No completed result');
  return latest;
}
