// Browser-only selection helpers. Never infer a selection from list size or recency.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const revision=n=>Number.isSafeInteger(n)&&n>=0;
const preference=p=>p===null||(p&&typeof p.model==='string'&&p.model.length>0&&typeof p.effort==='string'&&p.effort.length>0);
const same=(a,b)=>a===null?b===null:!!b&&a.model===b.model&&a.effort===b.effort;
const mode=m=>m==='native'||m==='hybrid';
export function validSessions(data){
  if(data?.selection!==null||!Array.isArray(data.conversations)||data.conversations.length>200)return false;
  const ids=new Set();
  return data.conversations.every(s=>{
    if(!s||typeof s.conversationId!=='string'||!uuid.test(s.conversationId)||ids.has(s.conversationId)||
       !mode(s.mode)||!revision(s.revision)||!(s.cwd===null||typeof s.cwd==='string')||
       typeof s.governanceEnabled!=='boolean'||!preference(s.modelPreference)||
       !Array.isArray(s.ownedThreadIds)||s.ownedThreadIds.some(id=>typeof id!=='string')||
       !(s.reservation===null||['reserved','uncertain'].includes(s.reservation?.state)))return false;
    ids.add(s.conversationId);return true;
  });
}
export function filteredSessions(sessions,query){
  const q=query.trim().toLowerCase();
  return sessions.filter(s=>!q||[s.title??'',s.conversationId,s.cwd??'',s.mode].some(v=>v.toLowerCase().includes(q)));
}
export function validCatalog(models){
  return Array.isArray(models)&&new Set(models.map(m=>m?.model)).size===models.length&&models.every(m=>m&&
    typeof m.name==='string'&&typeof m.model==='string'&&Array.isArray(m.efforts)&&
    m.efforts.every(e=>typeof e==='string'&&e.length>0));
}
export function applySelectedMutation(before,response,kind,value){
  if(!before||!response||response.conversationId!==before.conversationId)throw Error('Unexpected mutation identity');
  const next={...before};
  switch(kind){
    case 'mode':next.mode=value;break;
    case 'model':next.modelPreference=value;break;
    case 'governance':next.governanceEnabled=value;break;
    default:throw Error('Unexpected mutation kind');
  }
  const changed=next.mode!==before.mode||next.governanceEnabled!==before.governanceEnabled||!same(before.modelPreference,next.modelPreference);
  next.revision=before.revision+Number(changed);
  if(!revision(next.revision))throw Error('Invalid revision');
  if(kind==='governance'){
    if(response.policyRevision!==next.revision||response.enabled!==next.governanceEnabled||response.mode!==next.mode)throw Error('Unexpected governance revision');
  }else if(response.revision!==next.revision||response.cwd!==before.cwd||response.mode!==next.mode||
      response.governanceEnabled!==next.governanceEnabled||!same(next.modelPreference,response.modelPreference)){
    throw Error('Unexpected mutation revision or configuration');
  }
  // A configuration receipt cannot refresh reservation, ownership or task data.
  return {...next,applied:kind==='governance'?(changed?false:before.applied):response.applied,
    ownedThreadIds:[],reservation:null,snapshotStale:true};
}
