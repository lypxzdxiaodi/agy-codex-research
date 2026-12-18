// Local Antigravity logs are untrusted evidence, never authority for a workspace.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';

export const brainHome = () => path.join(os.homedir(),'.gemini','antigravity','brain');
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const fail=()=>{throw Error('History snapshot unavailable')};
const digest=value=>createHash('sha256').update(value).digest('hex');
const tailBytes=192*1024, headBytes=32*1024;

// Antigravity stores the display title separately from the transcript.
// Only accept the leading quoted field. Never use a title as an identity.
export function conversationTitle(brain,id){
  if(typeof id!=='string'||!uuid.test(id)||typeof brain!=='string')return '';
  const root=path.dirname(path.resolve(brain)),dir=path.join(root,'annotations');
  const file=path.join(dir,id+'.pbtxt');
  let fd;
  try{
    if(!fs.lstatSync(root).isDirectory()||!fs.lstatSync(dir).isDirectory())return '';
    const st=fs.lstatSync(file,{bigint:true});
    if(!st.isFile()||st.nlink!==1n||st.size>65536n)return '';
    fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    const actual=fs.fstatSync(fd,{bigint:true});
    if(actual.ino!==st.ino||actual.dev!==st.dev||actual.nlink!==1n||!actual.isFile())return '';
    const input=readBytes(fd,0,Math.min(8192,Number(st.size))).toString('utf8');
    const match=/^\s*title\s*:\s*("(?:[^"\\\r\n]|\\.)*")(?=\s|$)/.exec(input);
    if(!match||match[1].includes('\ufffd'))return '';
    const title=JSON.parse(match[1]).replace(/[\p{C}\s]+/gu,' ').trim();
    return clip(title,180);
  }catch{return ''}
  finally{if(fd!==undefined)fs.closeSync(fd)}
}

export function transcriptLocation(root,id) {
  if(!uuid.test(id))fail();
  let dir=path.resolve(root);
  for(const part of ['',id,'.system_generated','logs']){
    dir=path.join(dir,part);
    if(!fs.lstatSync(dir).isDirectory())fail();
  }
  const file=path.join(dir,'transcript.jsonl');
  const stat=fs.lstatSync(file,{bigint:true});
  if(!stat.isFile()||stat.nlink!==1n||stat.size<=0n||stat.size>BigInt(Number.MAX_SAFE_INTEGER))fail();
  return {file,stat};
}
function readBytes(fd,start,count){
  const b=Buffer.alloc(count);
  if(fs.readSync(fd,b,0,count,start)!==count)fail();
  return b;
}
function excerpt(row) {
  if(row?.status!=='DONE'||typeof row.content!=='string')return;
  const user=row.type==='USER_INPUT'&&row.source==='USER_EXPLICIT';
  if(!user&&!(row.type==='PLANNER_RESPONSE'&&row.source==='MODEL'&&!row.tool_calls))return;
  let value=row.content;
  if(user&&value.includes('<USER_REQUEST>')){
    const match=/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(value);
    if(!match)return;
    value=match[1];
  }
  value=value.split(/<ADDITIONAL_METADATA>|<environment_details>|<system-reminder>/i)[0]
    .replace(/[\p{C}\s]+/gu,' ').trim();
  // Omit the entire candidate even when the secret occurs beyond the cutoff.
  if(!value||/password|authorization|bearer |credential|api[_ -]?key|access[_ -]?token|secret|private key|密钥|密码|令牌|sk-[\w-]{10}|gh[pousr]_|[a-z0-9+/_=-]{40}/i.test(value))return;
  return {role:user?'User':'Gemini',value};
}
function rows(buffer,start,end){
  const values=[];
  for(const line of buffer.subarray(start,end).toString('utf8').split('\n')){
    if(line.includes('\ufffd'))continue;
    try{const item=excerpt(JSON.parse(line));if(item)values.push(item)}catch{/* malformed or partial */}
  }
  return values;
}
function clip(text,n){const chars=Array.from(text);return chars.length<=n?text:chars.slice(0,n-1).join('')+'…'}

export function capture(root,id,{pin,previewOnly=false,transcriptPath}={}){
  const {file,stat}=transcriptLocation(root,id);
  if(transcriptPath!==undefined && (typeof transcriptPath!=='string'||!path.isAbsolute(transcriptPath)||
      path.relative(file,transcriptPath)!==''))fail();
  const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try{
    const actual=fs.fstatSync(fd,{bigint:true});
    if(actual.ino!==stat.ino||actual.dev!==stat.dev||!actual.isFile()||actual.nlink!==1n)fail();
    const size=pin?pin.size:Number(actual.size);
    if(!Number.isSafeInteger(size)||size<1||size>Number(actual.size))fail();
    const head=readBytes(fd,0,Math.min(size,headBytes));
    const identity=digest([actual.dev,actual.ino,actual.birthtimeNs,digest(head)].join(':'));
    if(pin&&identity!==pin.identity)fail();
    const opening=rows(head,0,size===head.length?head.length:Math.max(0,head.lastIndexOf(10))).find(r=>r.role==='User');
    const result={identity,size,opening:opening?clip(opening.value,42):'',updated:Number(actual.mtimeMs)};
    if(previewOnly)return result;
    const tail=readBytes(fd,Math.max(0,size-tailBytes),Math.min(size,tailBytes));
    const entries=rows(tail,size===tail.length?0:(tail.indexOf(10)<0?tail.length:tail.indexOf(10)+1),tail.length);
    const latest=entries.findLast(r=>r.role==='User');
    const answer=entries.findLast(r=>r.role==='Gemini');
    const lines=[];
    if(opening&&opening.value!==latest?.value)lines.push('Opening request: '+clip(opening.value,300));
    if(latest)lines.push('Recent request: '+clip(latest.value,450));
    if(answer)lines.push('Recent reply (may predate request): '+clip(answer.value,650));
    const draft=lines.join('\n');
    const hash=digest(draft);
    if(pin?.hash&&pin.hash!==hash)fail();
    return {...result,draft,hash};
  }finally{fs.closeSync(fd)}
}
export function discover(root) {
  if(!fs.existsSync(root))return [];
  if(!fs.lstatSync(root).isDirectory())fail();
  const files=[];
  for(const id of fs.readdirSync(root).filter(x=>uuid.test(x))){
    try{files.push({id,updated:Number(transcriptLocation(root,id).stat.mtimeMs)})}catch{/* unavailable */}
  }
  const items=[];
  for(const {id} of files.sort((a,b)=>b.updated-a.updated).slice(0,200)){
    try{items.push({id,...capture(root,id,{previewOnly:true})})}catch{/* disappeared */}
  }
  return items;
}
