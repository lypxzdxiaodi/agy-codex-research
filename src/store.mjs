import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';
import { taskGovernance, validateTaskLedger, migrateTaskLedger, requireDependencies, scopeIntake, requireRevision } from './task-ledger-v2.mjs';
const fail = msg => { throw new Error(msg); };
const str = (x,n,max=20000) => typeof x==='string' && x.trim() && x.length<=max ? x.trim() : fail(`Invalid ${n}`);
const laneName = x => /^[a-zA-Z0-9_-]{1,64}$/.test(x??'') && !Object.hasOwn(Object.prototype,x)&&x!=='prototype' ? x : fail('Invalid lane');
const stamp=()=>new Date().toISOString();
export function rootFor(cwd) {
  if(typeof cwd!=='string'||!path.isAbsolute(cwd)) fail('cwd must be absolute');
  const dir=fs.realpathSync(cwd); if(!fs.statSync(dir).isDirectory()) fail('cwd is not a directory');
  const r=spawnSync('git',['-C',dir,'rev-parse','--show-toplevel'],{encoding:'utf8',windowsHide:true});
  return r.status===0 ? fs.realpathSync(r.stdout.trim()) : dir;
}
export class Store {
  constructor(base=process.env.AGY_RESEARCH_HOME || path.join(os.homedir(),'.agy-codex-research')) {this.base=path.resolve(base);}
  file(root) {return path.join(this.base,createHash('sha256').update(process.platform==='win32'?root.toLowerCase():root).digest('hex')+'.json');}
  transaction(cwd,fn,write=true) {
    const root=rootFor(cwd), file=this.file(root), lock=file+'.lock';
    fs.mkdirSync(this.base,{recursive:true,mode:0o700});
    let fd; try {fd=fs.openSync(lock,'wx',0o600);} catch(e){if(e.code==='EEXIST') fail('Project ledger busy; do not remove lock until all writers are stopped');throw e;}
    try {
      let raw;
      try { raw=fs.readFileSync(file); } catch(e) { if(e.code!=='ENOENT') throw e; }
      const previous=raw===undefined?{version:2,root,sequence:0,lanes:{},tasks:[]}:JSON.parse(raw.toString('utf8'));
      const migrating=previous.version===1;
      const state=migrating?migrateTaskLedger(previous,root):validateTaskLedger(previous,root);
      const out=fn(state);
      validateTaskLedger(state,root);
      if(write){
        // Save exact legacy bytes before replacing the ledger. A previous
        // interrupted migration may reuse only the byte-identical backup.
        if(migrating){
          const backup=file+'.v1.bak';
          try { fs.writeFileSync(backup,raw,{mode:0o600,flag:'wx'}); }
          catch(e){ if(e.code!=='EEXIST'||!fs.readFileSync(backup).equals(raw)) throw e; }
        }
        const tmp=file+'.'+randomUUID()+'.tmp';
        let out;
        try{
          out=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(out,JSON.stringify(state,null,2)+'\n');fs.fsyncSync(out);fs.closeSync(out);out=undefined;fs.renameSync(tmp,file);
          if(process.platform!=='win32'){const dir=fs.openSync(this.base,'r');try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}}
        }
        finally{if(out!==undefined)fs.closeSync(out);if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
      }
      return out;
    } finally {fs.closeSync(fd);fs.unlinkSync(lock);}
  }
  status(cwd){return this.transaction(cwd,s=>s,false);}
  profile(cwd,lane,profile){lane=laneName(lane);if(!profile||typeof profile!=='object'||Array.isArray(profile)||Object.keys(profile).some(k=>!['model','effort','speedNote'].includes(k)))fail('Invalid profile');return this.transaction(cwd,s=>{if(s.tasks.some(t=>t.lane===lane&&!['accepted','archived','cancelled'].includes(t.status)))fail('Finish or cancel lane tasks before changing profile');const old=s.lanes[lane]??{};const next={...old};for(const k of ['model','effort','speedNote'])if(profile[k]!==undefined)next[k]=str(profile[k],k,200);s.lanes[lane]=next;return next;});}
  bind(cwd,lane,thread){lane=laneName(lane);return this.transaction(cwd,s=>{if(s.tasks.some(t=>t.lane===lane&&!['accepted','archived','cancelled'].includes(t.status)))fail('Finish or cancel lane tasks before binding');const id=str(thread,'thread_id',200);if(Object.entries(s.lanes).some(([k,v])=>k!==lane&&v.thread_id===id))fail('Thread already bound to another lane');return s.lanes[lane]={...s.lanes[lane],thread_id:id};});}
  plan(cwd,lane,p,expected=null){lane=laneName(lane);return this.transaction(cwd,s=>{if(expected!==null&&(s.root!==expected.root||s.sequence!==expected.sequence))fail('Stale task register snapshot');const mode=p.mode??'write';if(!['write','review'].includes(mode))fail('Invalid mode');const t={id:++s.sequence,lane,mode,goal:str(p.goal,'goal'),scope:str(p.scope,'scope'),checks:str(p.checks,'checks'),status:'planned',created:stamp(),events:[],governance:taskGovernance(p.dependsOn??[])};const intake=scopeIntake(p);if(intake)t.governance.intake=intake;s.tasks.push(t);s.lanes[lane]??={};return t;});}
  // Scope changes are deliberately limited to work not yet dispatched.
  // Previously executed work needs reconciliation and a distinct follow-up
  // task; never clear existing execution evidence to make it dispatchable.
  revise(cwd,id,expected,p,snapshot=null){
    return this.transaction(cwd,s=>{
      const t=this.task(s,id),g=t.governance;
      if(snapshot!==null&&(s.root!==snapshot.root||!isDeepStrictEqual(t,snapshot.task)))fail('Stale task scope snapshot');
      if(expected===undefined)fail('Explicit expected revision required');
      requireRevision(t,expected);
      if(!['planned','approved'].includes(t.status)||t.dispatch||t.thread_id)fail('Cannot revise a task after dispatch; reconcile and register a follow-up');
      if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).some(k=>!['goal','scope','checks','dependsOn','outOfScope','allowedOperations','stopConditions','reason'].includes(k)))fail('Invalid scope revision');
      const goal=str(p.goal,'goal'),scope=str(p.scope,'scope'),checks=str(p.checks,'checks');
      const intake=scopeIntake(p,true),reason=str(p.reason,'revision reason');
      const deps=taskGovernance(p.dependsOn??g.dependsOn).dependsOn;
      if(!Number.isSafeInteger(g.revision+1))fail('Task revision exhausted');
      g.revisions??=[];
      g.revisions.push({revision:g.revision,goal:t.goal,scope:t.scope,checks:t.checks,
        dependsOn:[...g.dependsOn],intake:g.intake??null,approval:g.approval,reason,at:stamp()});
      g.revision++;g.dependsOn=deps;g.intake=intake;g.approval=null;g.acceptance=null;
      t.goal=goal;t.scope=scope;t.checks=checks;
      return this.event(t,'planned','Scope revised; fresh approval required');
    });
  }
  task(s,id){if(!Number.isSafeInteger(id)||id<1)fail('Invalid task id');return s.tasks.find(t=>t.id===id)??fail('Task not found');}
  event(t,status,note){t.status=status;t.events.push({status,at:stamp(),...(note?{note}:{} )});return t;}
  approve(cwd,id,expected){return this.transaction(cwd,s=>{const t=this.task(s,id);requireRevision(t,expected);if(t.status!=='planned'&&!(t.status==='approved'&&t.governance.legacy&&t.governance.approval===null))fail('Only planned or unverified legacy approved tasks can be approved');t.governance.approval={revision:t.governance.revision,at:stamp()};return this.event(t,'approved');});}
  prepare(cwd,id){return this.transaction(cwd,s=>{const t=this.task(s,id);if(t.governance.approval?.source==='local-confirmed-governance')fail('Trusted governance tasks require guarded runtime admission');if(t.status!=='approved'||t.governance.approval?.revision!==t.governance.revision)fail('Task must be approved once for its current revision by user CLI; do not re-dispatch');requireDependencies(s,t);if(s.tasks.some(x=>x.id!==id&&['dispatching','running','uncertain'].includes(x.status)))fail('Another task may be executing in this project');const p=s.lanes[t.lane]??{};if(t.mode==='review'&&p.thread_id)fail('Review requires an unbound separate lane (fresh read-only thread)');
    const args={prompt:`Task ${t.id}; lane ${t.lane}\nGoal: ${t.goal}\nAuthorized scope: ${t.scope}\nAcceptance checks: ${t.checks}${t.governance.intake?`\nOut of scope: ${t.governance.intake.outOfScope}\nAllowed operations: ${t.governance.intake.allowedOperations}\nStop conditions: ${t.governance.intake.stopConditions}`:''}\nDo not exceed scope, delete experiment data, commit/push, or claim unrun checks passed. Report changed files, commands, actual results, limitations, artifact paths.`,cwd:s.root, sandbox:t.mode==='review'?'read-only':'workspace-write',approval:'on-request',wait_seconds:90,...(p.thread_id?{thread_id:p.thread_id}:{}),...(p.model?{model:p.model}:{}),...(p.effort?{effort:p.effort}:{})};t.dispatch={args,at:stamp()};this.event(t,'dispatching');return {task_id:id,codex_run:args,speed_note:p.speedNote??'Use locally configured Codex service tier; not passed by this extension.'};});}
  record(cwd,id,r){return this.transaction(cwd,s=>{const t=this.task(s,id);if(t.governance.runtime)fail('Governed runtime evidence cannot be model-recorded');if(!['dispatching','running','uncertain'].includes(t.status))fail('Task is not in execution');const status=r.status;if(!['running','completed','failed','uncertain'].includes(status))fail('Invalid record status');const tid=r.thread_id===undefined?t.thread_id:str(r.thread_id,'thread_id',200);if(t.dispatch.args.thread_id&&tid&&tid!==t.dispatch.args.thread_id)fail('Returned thread differs from bound thread');if(t.thread_id&&tid&&tid!==t.thread_id)fail('Thread changed');if(['running','completed'].includes(status)&&!tid)fail('Thread ID required');if(tid&&Object.entries(s.lanes).some(([k,v])=>k!==t.lane&&v.thread_id===tid))fail('Thread bound to another lane');if(tid){t.thread_id=tid;if(t.mode==='write')s.lanes[t.lane].thread_id=tid;}if(['completed','failed'].includes(status)){t.result=str(r.result,'result');t.evidence=str(r.evidence,'evidence');}return this.event(t,status,r.note===undefined?undefined:str(r.note,'note'));});}
  accept(cwd,id,expected){return this.transaction(cwd,s=>{const t=this.task(s,id);requireRevision(t,expected);if(t.governance.approval?.source==='local-confirmed-governance')fail('Trusted governance tasks require verified runtime acceptance');if(t.status!=='completed'||t.governance.approval?.revision!==t.governance.revision)fail('Only completed revision-approved tasks can be accepted after human verification');requireDependencies(s,t);t.governance.acceptance={revision:t.governance.revision,at:stamp()};return this.event(t,'accepted');});}
  cancel(cwd,id,note){return this.transaction(cwd,s=>{const t=this.task(s,id);if(t.governance.runtime)fail('Governed runtime cancellation requires trusted reconciliation');if(!['planned','approved','failed','uncertain','dispatching','running','completed'].includes(t.status))fail('Cannot cancel');return this.event(t,'cancelled',str(note,'confirmation of stopped/reconciled execution'));});}
  archive(cwd,id,note){return this.transaction(cwd,s=>{const t=this.task(s,id);if(!['accepted','cancelled','failed'].includes(t.status))fail('Accept, cancel, or fail task first');t.governance.archivedFrom=t.status;return this.event(t,'archived',str(note,'handoff summary'));});}
}
