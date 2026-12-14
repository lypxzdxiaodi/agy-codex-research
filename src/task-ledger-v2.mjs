// Local task schema, dependency and revision gates. Historical v1 approval
// and acceptance are not authorization under the v2 criteria.
import {exactModelPreference} from './model-catalog.mjs';
const fail = () => { throw Error('Invalid task ledger schema or dependencies'); };
const positive = n => Number.isSafeInteger(n) && n > 0;
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
// Keep only bounded wire identifiers, never free-form service diagnostics.
export const MAX_MODEL_REROUTES=32;
const routeId=v=>typeof v==='string'&&v.length>0&&v.length<=512&&!/[\s\p{C}]/u.test(v);
const routeModel=v=>routeId(v)&&v.length<=256;
export function modelRerouteObservation(p) {
  if(!routeId(p?.threadId)||!routeId(p?.turnId)||!routeModel(p?.fromModel)||!routeModel(p?.toModel))return null;
  return {source:'model/rerouted',threadId:p.threadId,turnId:p.turnId,fromModel:p.fromModel,toModel:p.toModel};
}
const statuses = new Set(['planned','approved','dispatching','running','uncertain','completed','failed','accepted','cancelled','archived']);
const revisionRecord = x => x === null || (object(x) && positive(x.revision) && typeof x.at === 'string');
const validApproval = x => revisionRecord(x) && (x===null || !Object.hasOwn(x,'source') ||
  (x.source==='local-confirmed-governance' && typeof x.conversationId==='string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x.conversationId) && positive(x.linkCount)));
// Optional fields on historical v2 ledgers are deliberately not fabricated.
const validRuntimeAcceptance = (a,r,g) => revisionRecord(a) && a!==null &&
  Object.keys(a).length===11 && a.source==='local-confirmed-runtime-acceptance' &&
  a.revision===g.revision && a.conversationId===r.conversationId &&
  Number.isSafeInteger(a.policyRevision) && a.policyRevision>=0 && a.linkCount===r.linkCount &&
  a.reservationId===r.reservationId && a.threadId===r.terminal?.threadId &&
  a.turnId===r.terminal?.turnId && r.terminal?.status==='completed' &&
  scopeText(a.evaluation) && a.evaluation.length<=4000 &&
  Array.isArray(a.dependencies) && a.dependencies.length===g.dependsOn.length &&
  a.dependencies.every((d,i)=>object(d)&&Object.keys(d).length===3&&
    d.id===g.dependsOn[i]&&positive(d.revision)&&d.acceptance!==null&&
    revisionRecord(d.acceptance)&&d.acceptance.revision===d.revision);
const scopeKeys = ['outOfScope','allowedOperations','stopConditions'];
const scopeText = x => typeof x === 'string' && x.trim().length>0 && x.length<=20000;
const validScope = x => object(x) && Object.keys(x).length===scopeKeys.length && scopeKeys.every(k=>scopeText(x[k]));
export function scopeIntake(p, required=false) {
  if (!object(p)) fail();
  if (!required && !scopeKeys.some(k=>Object.hasOwn(p,k))) return null;
  const intake=Object.fromEntries(scopeKeys.map(k=>[k,p[k]]));
  if (!validScope(intake)) throw Error('Complete outOfScope, allowedOperations and stopConditions are required');
  return Object.fromEntries(scopeKeys.map(k=>[k,intake[k].trim()]));
}
export function requireRevision(t, expected) {
  // Preserve v1/v2 first-revision CLI compatibility only. All changed
  // scopes require an explicit reviewed revision, never the latest by guess.
  if ((expected===undefined && t.governance.revision!==1) ||
      (expected!==undefined && (!positive(expected) || expected!==t.governance.revision)))
    throw Error('Stale or missing task scope revision');
}
export function taskGovernance(dependsOn = [], legacy = false) {
  if (!Array.isArray(dependsOn) || dependsOn.some(x => !positive(x)) || new Set(dependsOn).size !== dependsOn.length) fail();
  return { revision: 1, dependsOn: [...dependsOn], approval: null, acceptance: null, archivedFrom: null, legacy };
}
export function validateTaskLedger(s, root) {
  if (!object(s) || s.version !== 2 || s.root !== root || !Number.isSafeInteger(s.sequence) || s.sequence < 0 ||
      !object(s.lanes) || !Array.isArray(s.tasks)) fail();
  const ids = new Map();
  for (const t of s.tasks) {
    const g = t?.governance;
    if (!object(t) || !positive(t.id) || t.id > s.sequence || ids.has(t.id) ||
        !statuses.has(t.status) || !Array.isArray(t.events) ||
        !object(g) || !positive(g.revision) || typeof g.legacy !== 'boolean' ||
        !validApproval(g.approval) || !revisionRecord(g.acceptance) ||
        (g.approval && g.approval.revision > g.revision) ||
        (g.acceptance && g.acceptance.revision > g.revision) ||
        !(g.archivedFrom === null || ['accepted','failed','cancelled'].includes(g.archivedFrom)) ||
        !Array.isArray(g.dependsOn) || g.dependsOn.some(x => !positive(x)) ||
        new Set(g.dependsOn).size !== g.dependsOn.length) fail();
    if (g.intake!==undefined && g.intake!==null && !validScope(g.intake)) fail();
    if (g.revisions!==undefined) {
      if (!Array.isArray(g.revisions) || g.revisions.length!==g.revision-1 ||
          g.revisions.some((h,i)=>!object(h)||h.revision!==i+1||!scopeText(h.goal)||
            !scopeText(h.scope)||!scopeText(h.checks)||!scopeText(h.reason)||
            !Array.isArray(h.dependsOn)||!validApproval(h.approval)||
            (h.approval && h.approval.revision!==h.revision)||
            (h.intake!==null && !validScope(h.intake))||typeof h.at!=='string')) fail();
    } else if (g.revision!==1) fail();
    if (g.sessionLinks!==undefined && (!Array.isArray(g.sessionLinks) || g.sessionLinks.some(h=>
      !object(h)||!positive(h.taskRevision)||h.taskRevision>g.revision||
      typeof h.conversationId!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(h.conversationId)||
      !Number.isSafeInteger(h.policyRevision)||h.policyRevision<0||
      !(h.threadId===null||(typeof h.threadId==='string'&&h.threadId.length>0&&h.threadId.length<=512&&!/[\s\0]/.test(h.threadId)))||
      !['native','hybrid'].includes(h.mode)||h.source!=='local-confirmed-association'||
      !scopeText(h.checkpoint)||!scopeText(h.evidence)||!scopeText(h.remaining)||typeof h.at!=='string'||
      (Object.hasOwn(h,'supersededApproval')&&(!validApproval(h.supersededApproval)||h.supersededApproval===null))))) fail();
    if (g.approval?.source==='local-confirmed-governance') {
      const link=g.sessionLinks?.[g.approval.linkCount-1];
      if(!link||g.sessionLinks.length!==g.approval.linkCount||link.conversationId!==g.approval.conversationId||
        link.taskRevision!==g.approval.revision||g.approval.revision!==g.revision) fail();
    }
    if (g.runtime!==undefined) {
      const r=g.runtime,a=g.approval;
      const wireId=v=>typeof v==='string'&&v.length>0&&v.length<=512&&!/[\s\0]/.test(v);
      if(!object(r)||r.taskId!==t.id||r.taskRevision!==g.revision||!positive(r.linkCount)||
        a?.source!=='local-confirmed-governance'||a.linkCount!==r.linkCount||a.conversationId!==r.conversationId||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(r.reservationId??'')||
        !(r.requestedThreadId===null||wireId(r.requestedThreadId))||
        r.sandbox!==(t.mode==='review'?'read-only':'workspace-write')||typeof r.at!=='string')fail();
      // Older v2 records keep absent provenance; never backfill from today's policy.
      const e=r.modelEvidence;
      if(e!==undefined){
        if(!object(e)||Object.keys(e).length!==(Object.hasOwn(e,'reroutes')?6:5)||e.actualModel!==null||e.actualSource!=='unknown'||
           (e.selectedProfile===null?e.selectedSource!=='unset':e.selectedSource!=='session-policy-at-admission'))fail();
        if(e.selectedProfile!==null)exactModelPreference(e.selectedProfile);
        const o=e.threadConfiguration;
        if(o!==null&&(!object(o)||Object.keys(o).length!==4||!e.selectedProfile||
           o.source!==(r.requestedThreadId===null?'thread/start':'thread/resume')||
           !wireId(o.threadId)||(r.requestedThreadId!==null&&o.threadId!==r.requestedThreadId)||
           (o.model!==null&&o.model!==e.selectedProfile.model)||
           (o.effort!==null&&o.effort!==e.selectedProfile.effort)||
           (r.checkpoint?.threadId!=null&&o.threadId!==r.checkpoint.threadId)||
           (r.terminal&&o.threadId!==r.terminal.threadId)))fail();
        if(Object.hasOwn(e,'reroutes')){
          const binding=r.terminal??r.checkpoint;
          if(!binding?.threadId||!binding?.turnId||!Array.isArray(e.reroutes)||
             e.reroutes.length===0||e.reroutes.length>MAX_MODEL_REROUTES||
             e.reroutes.some(x=>!object(x)||Object.keys(x).length!==5||x.source!=='model/rerouted'||
               !modelRerouteObservation(x)||x.threadId!==binding.threadId||x.turnId!==binding.turnId)||
             new Set(e.reroutes.map(x=>JSON.stringify([x.fromModel,x.toModel]))).size!==e.reroutes.length)fail();
        }
      }
      const c=r.checkpoint;
      if(c!==undefined&&(!object(c)||Object.keys(c).length!==4||
        !['running','uncertain'].includes(c.status)||typeof c.at!=='string'||
        !(c.threadId===null||wireId(c.threadId))||!(c.turnId===null||wireId(c.turnId))||
        (c.turnId!==null&&c.threadId===null)||(c.status==='running'&&(!c.threadId||!c.turnId))||
        (r.requestedThreadId!==null&&c.threadId!==r.requestedThreadId)))fail();
      const orphan=r.orphanCancellation;
      if(orphan!==undefined){
        if(!object(orphan)||Object.keys(orphan).length!==4||
          orphan.source!=='local-confirmed-orphan-reconciliation'||typeof orphan.at!=='string'||
          !Number.isSafeInteger(orphan.policyRevision)||orphan.policyRevision<0||
          orphan.userConfirmedWritersStopped!==true||r.terminal!==undefined||c!==undefined||
          t.thread_id!==undefined||g.acceptance!==null||
          !(t.status==='cancelled'||(t.status==='archived'&&g.archivedFrom==='cancelled')))fail();
      } else if(r.terminal===undefined){
        if(t.status!==(c?.status??'dispatching')||t.thread_id!==undefined)fail();
      }
      else if(!object(r.terminal)||!wireId(r.terminal.threadId)||!wireId(r.terminal.turnId)||
        !['completed','failed','interrupted'].includes(r.terminal.status)||t.thread_id!==r.terminal.threadId||
        (r.requestedThreadId!==null&&r.requestedThreadId!==r.terminal.threadId)||
        (c?.threadId!=null&&c.threadId!==r.terminal.threadId)||
        (c?.turnId!=null&&c.turnId!==r.terminal.turnId)||
        !['completed','failed','accepted','archived'].includes(t.status))fail();
      const accepted=t.status==='accepted'||(t.status==='archived'&&g.archivedFrom==='accepted');
      if(accepted ? !validRuntimeAcceptance(g.acceptance,r,g) : g.acceptance!==null)fail();
    } else if(g.acceptance?.source==='local-confirmed-runtime-acceptance')fail();
    ids.set(t.id,t);
  }
  // Existing tasks can be referenced, not fabricated. Iterative graph walk
  // avoids recursion overflow on a damaged or unusually large local ledger.
  const indegree = new Map(), successors = new Map();
  for (const t of s.tasks) {
    indegree.set(t.id,t.governance.dependsOn.length);
    for (const id of t.governance.dependsOn) {
      if (!ids.has(id) || id === t.id) fail();
      if (!successors.has(id)) successors.set(id,[]);
      successors.get(id).push(t.id);
    }
  }
  const ready = [...indegree].filter(([,n])=>n===0).map(([id])=>id);
  for (let i=0;i<ready.length;i++) for (const next of successors.get(ready[i])??[]) {
    const n=indegree.get(next)-1; indegree.set(next,n);
    if (n===0) ready.push(next);
  }
  if (ready.length !== ids.size) fail();
  return s;
}
export function migrateTaskLedger(v1, root) {
  if (!object(v1) || v1.version !== 1 || v1.root !== root || !Array.isArray(v1.tasks)) fail();
  const s = structuredClone(v1);
  s.version = 2;
  for (const t of s.tasks) {
    if (!object(t) || Object.hasOwn(t,'governance')) fail();
    t.governance = taskGovernance([],true);
    // Preserve the old events, outcome, thread IDs, dispatch and evidence
    // exactly. Never infer a v2 approval or acceptance from those events.
    if (t.status === 'archived') {
      const prior=t.events?.at(-2)?.status;
      if (['accepted','failed','cancelled'].includes(prior)) t.governance.archivedFrom=prior;
    }
  }
  return validateTaskLedger(s,root);
}
export function acceptedDependency(t) {
  return Boolean(t && (t.status==='accepted' || (t.status==='archived' && t.governance.archivedFrom==='accepted')) &&
    t.governance.acceptance?.revision===t.governance.revision &&
    t.governance.approval?.revision===t.governance.revision);
}
export function requireDependencies(s,t) {
  if (t.governance.dependsOn.some(id => !acceptedDependency(s.tasks.find(x=>x.id===id))))
    throw Error('Task dependencies must be accepted at their current scope revision');
}
