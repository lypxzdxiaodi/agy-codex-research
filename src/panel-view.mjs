import { App } from '@modelcontextprotocol/ext-apps';
import { PanelClientRequest } from './panel-client-request.mjs';
import { CLIENT_MS, InteractionError } from './interaction-budget.mjs';
const app = new App({ name: 'AGY Research Control', version: '0.2.0' });
const el = id => document.getElementById(id);
const refresh = el('refresh'), select = el('sessions'), native = el('native'), hybrid = el('hybrid'), notice = el('notice'), details = el('details');
const models = el('models'), catalog = el('catalog');
const governanceOn = el('governance-on'), governanceOff = el('governance-off');
const model = el('model'), effort = el('effort'), save = el('save-model');
const thread = el('owned-thread'), readStatus = el('read-status'), threadStatus = el('thread-status');
const listTasks = el('list-tasks'), taskList = el('task-list'), planTask = el('plan-task');
const taskChoice=el('task-choice'), detailButton=el('task-detail'), taskBrief=el('task-brief'), linkThread=el('link-thread'), linkButton=el('link-task'), approveButton=el('approve-task');
const linkFields=['checkpoint','evidence','remaining'];
let taskDetail=null;
const selectedTask=()=>taskSnapshot?.tasks.find(t=>String(t.taskId)===taskChoice.value);
const taskFields = ['goal','scope','checks','outOfScope','allowedOperations','stopConditions'];
const reviseFields=['deps',...taskFields,'reason'];
const reviseInputs=reviseFields.map(k=>el('revise-'+k)),reviseButton=el('revise-task'),evaluation=el('accept-evaluation'),acceptButton=el('accept-task'),orphanButton=el('cancel-orphan');
const archiveSummary=el('archive-summary'),archiveButton=el('archive-task');
const planInputs = ['lane','mode','deps',...taskFields].map(k=>el('task-'+k));
let connected = false, busy = false, sessions = [], options = [], taskSnapshot = null;
const chosenModel = () => options.find(m => m.model === model.value);
const chosen = () => sessions.find(s => s.conversationId === select.value);
function render() {
  const s = chosen();
  refresh.disabled = !connected || busy;
  models.disabled = !connected || busy;
  select.disabled = !connected || busy || !sessions.length;
  const m = chosenModel();
  thread.disabled = !connected || busy || !s || !s.ownedThreadIds.length;
  readStatus.disabled = !connected || busy || !s || !s.ownedThreadIds.includes(thread.value);
  model.disabled = !connected || busy || !s || !options.length;
  effort.disabled = !connected || busy || !s || !m || !m.efforts.length;
  save.disabled = !connected || busy || !s || !m || !m.efforts.includes(effort.value);
  native.disabled = !connected || busy || !s || s.mode === 'native';
  hybrid.disabled = !connected || busy || !s || s.mode === 'hybrid';
  governanceOn.disabled = !connected || busy || !s || !s.cwd || s.governanceEnabled !== false;
  governanceOff.disabled = !connected || busy || !s || s.governanceEnabled !== true;
  listTasks.disabled = !connected || busy || !s || !s.cwd;
  const canPlan = connected && !busy && s?.governanceEnabled === true && taskSnapshot?.conversationId === s.conversationId && taskSnapshot?.policyRevision === s.revision;
  for(const input of planInputs) input.disabled = !canPlan;
  planTask.disabled = !canPlan;
  const selected=selectedTask();
  const canRead=connected&&!busy&&s&&selected&&taskSnapshot?.conversationId===s.conversationId&&taskSnapshot?.policyRevision===s.revision;
  taskChoice.disabled=!(connected&&!busy&&s&&taskSnapshot?.tasks.length);
  detailButton.disabled=!canRead;
  const current=canRead&&taskDetail&&taskDetail.taskId===selected.taskId&&taskDetail.taskRevision===selected.taskRevision&&taskDetail.linkCount===selected.linkCount;
  const canLink=current&&s.governanceEnabled===true&&['planned','approved'].includes(taskDetail.status);
  linkThread.disabled=!canLink;
  for(const k of linkFields)el('link-'+k).disabled=!canLink;
  linkButton.disabled=!canLink;
  approveButton.disabled=!(canLink&&taskDetail.status==='planned'&&taskDetail.association==='selected'&&taskDetail.link?.taskRevision===taskDetail.taskRevision&&taskDetail.intake);
  for(const input of reviseInputs)input.disabled=!canLink;
  reviseButton.disabled=!canLink;
  const canAccept=current&&taskDetail.status==='completed'&&taskDetail.runtime?.terminal?.status==='completed';
  evaluation.disabled=!canAccept;acceptButton.disabled=!canAccept;
  orphanButton.disabled=!(current&&taskDetail.status==='dispatching'&&taskDetail.runtime&&!taskDetail.runtime.checkpoint&&!taskDetail.runtime.terminal&&!taskDetail.runtime.orphanCancelled);
  const canArchive=current&&['accepted','failed','cancelled'].includes(taskDetail.status)&&taskDetail.association==='selected'&&taskDetail.link?.taskRevision===taskDetail.taskRevision;
  archiveSummary.disabled=!canArchive;archiveButton.disabled=!canArchive;
  details.textContent = s ? [
    'Conversation: ' + s.conversationId, 'Workspace: ' + (s.cwd ?? '(none)'),
    'Mode: ' + s.mode, 'Revision: ' + s.revision,
    'Task governance: ' + (s.governanceEnabled === true ? 'enabled' : 'disabled'),
    'Codex profile: ' + (s.modelPreference ? s.modelPreference.model + ' / ' + s.modelPreference.effort : '(unset — new Codex work is blocked)'),
    'Owned threads: ' + (s.ownedThreadIds.join(', ') || '(none)'),
    'Reservation: ' + (s.reservation?.state ?? 'none')
  ].join('\n') : 'No conversation selected.';
}
function fill() {
  select.replaceChildren(new Option('Choose a conversation', ''));
  for (const s of sessions) select.append(new Option(s.conversationId + ' | ' + (s.cwd ?? '(no workspace)') + ' | ' + s.mode, s.conversationId));
  select.value = ''; clearTasks(); fillThreads(); fillModels(); render();
}
function fillThreads() {
  thread.replaceChildren(new Option('Choose a thread', ''));
  for (const id of chosen()?.ownedThreadIds ?? []) thread.append(new Option(id, id));
  thread.value = ''; threadStatus.textContent = ''; render();
}
function fillEfforts() {
  effort.replaceChildren(new Option('Choose an effort', ''));
  for (const e of chosenModel()?.efforts ?? []) effort.append(new Option(e, e));
  effort.value = ''; render();
}
function fillModels() {
  model.replaceChildren(new Option('Choose a model', ''));
  for (const m of options) if (m.efforts.length) model.append(new Option(m.name + ' (' + m.model + ')', m.model));
  model.value = ''; fillEfforts();
}
function clearTaskDetail(){
  taskDetail=null;taskBrief.textContent='';
  linkThread.replaceChildren(new Option('Choose explicitly',''));
  for(const k of linkFields)el('link-'+k).value='';
  for(const input of reviseInputs)input.value='';
  evaluation.value='';archiveSummary.value='';
}
function clearTasks() {
  clearTaskDetail();taskChoice.replaceChildren(new Option('Choose a task',''));
  taskSnapshot = null; taskList.textContent = '';
  for(const input of planInputs) input.value = '';
}
function clearSnapshots() {
  sessions = []; options = []; catalog.textContent = ''; fill();
}
const cancelRequest=el('cancel-request'),requestClock=el('request-clock');
const stageMessages={
  sent:'Request sent. Waiting for local confirmation (window visibility not verified).',
  received:'Server received the request. Waiting for local confirmation (window visibility not verified).',
  child_started:'Confirmation process started; window visibility not yet verified.',
  window_visible:'Server verified the native confirmation window was visible. Review and decide there.'
};
const errorMessages={
  busy:'Another confirmation is still pending. Cancel or close that window, then refresh and choose again.',
  cancelled:'Request cancelled. A completed change may already have been saved; refresh and choose again.',
  timeout:'Request timed out. Close any remaining confirmation window; refresh and choose again.',
  launch:'Could not start the local confirmation window. Check the desktop environment and retry.',
  invisible:'The Windows confirmation window was not visible on screen. No approval was accepted; retry.',
  invalid_response:'Unexpected response. Refresh and choose again.',
  conflict:'Configuration changed. Refresh and explicitly select the conversation again.',
  denied:'Request denied or no longer available. Refresh and choose again.',
  unavailable:'Connection or host request unavailable. Reopen the panel and retry.'
};
const clientRequest=new PanelClientRequest((name,args,opts)=>app.callServerTool({name,arguments:args},opts),{
  onStage:stage=>{notice.textContent=stageMessages[stage]}
});
async function request(name,args){return clientRequest.run(name,args)}
cancelRequest.addEventListener('click',()=>clientRequest.cancel());
function closePanel(){
  clientRequest.cancel();
  clearSnapshots();
}
app.onteardown=async()=>{closePanel();return {}};
window.addEventListener('pagehide',closePanel);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')closePanel()});
async function act(fn) {
  if (!connected || busy) return;
  busy = true; notice.textContent = stageMessages.sent; render();
  cancelRequest.hidden=false;cancelRequest.disabled=false;requestClock.hidden=false;
  const started=performance.now();
  const tick=()=>{requestClock.textContent='Request deadline: '+Math.max(0,Math.ceil((CLIENT_MS-(performance.now()-started))/1000))+' s'};
  tick();const timer=setInterval(tick,250);
  try { await fn(); }
  catch(error) {
    clearSnapshots();
    notice.textContent=errorMessages[error?.category]??errorMessages.invalid_response;
  }
  finally { clearInterval(timer);cancelRequest.hidden=true;cancelRequest.disabled=true;requestClock.hidden=true;busy = false; render(); }
}
refresh.addEventListener('click', () => act(async () => {
  const data = await request('panel_list', {});
  if (!Array.isArray(data.conversations) || data.selection !== null) throw Error('Unexpected response');
  sessions = data.conversations; options = []; catalog.textContent = ''; fill();
  notice.textContent = sessions.length ? 'Choose the exact conversation. Nothing has been changed.' : 'No observed conversations. Use the conversation once so the host hook can observe it.';
}));
models.addEventListener('click', () => act(async () => {
  options = []; catalog.textContent = ''; fillModels();
  const data = await request('panel_models', {});
  if (!Array.isArray(data.models)) throw Error('Unexpected catalog');
  catalog.textContent = data.models.map(m => m.name + ' (' + m.model + ') | efforts: ' +
    (m.efforts.join(', ') || '(none listed)') + ' | suggested: ' + (m.defaultEffort ?? '(none)')).join('\n') || 'No visible models returned.';
  options = data.models; fillModels();
  notice.textContent = 'Catalog loaded. Explicitly select a model and effort, then save with local confirmation. Nothing has changed.';
}));
select.addEventListener('change', () => { clearTasks(); fillThreads(); fillModels(); });
listTasks.addEventListener('click', () => {
  const s=chosen(); if(!s) return;
  return act(async()=>{
    clearTasks();
    const data=await request('panel_tasks',{conversationId:s.conversationId,policyRevision:s.revision});
    if(data.conversationId!==s.conversationId||data.policyRevision!==s.revision||!Number.isSafeInteger(data.sequence)||!Array.isArray(data.tasks))throw Error('Unexpected task snapshot');
    taskSnapshot=data;
    for(const t of data.tasks)taskChoice.append(new Option('#'+t.taskId+' r'+t.taskRevision+' | '+t.status+' | '+t.goal,String(t.taskId)));
    taskList.textContent=data.tasks.map(t=>'#'+t.taskId+' r'+t.taskRevision+' | '+t.status+' | '+t.mode+' | '+t.lane+' | deps: '+(t.dependsOn.join(', ')||'none')+' | link '+t.linkCount+' ('+t.association+') | '+t.goal).join('\n')||'No registered tasks.';
    notice.textContent='Task summaries loaded. Registration is planning only.';
  });
});
taskChoice.addEventListener('change',()=>{clearTaskDetail();render();});
function taskSelection(){
  const s=chosen(),t=selectedTask();
  if(!s||!t||taskSnapshot?.conversationId!==s.conversationId||taskSnapshot?.policyRevision!==s.revision)return null;
  return {conversationId:s.conversationId,policyRevision:s.revision,taskId:t.taskId,taskRevision:t.taskRevision,linkCount:t.linkCount};
}
detailButton.addEventListener('click',()=>{
  const args=taskSelection();if(!args)return;
  return act(async()=>{
    clearTaskDetail();
    const d=await request('panel_task_detail',args);
    if(Object.keys(args).some(k=>d[k]!==args[k]))throw Error('Unexpected detail');
    taskDetail=d;
    taskBrief.textContent=JSON.stringify(d,null,2);
    if(d.runtime)taskBrief.textContent+='\n\nModel evidence: selected profile and thread configuration are not proof of actual inference. Service-reported reroutes (if observed) are routing evidence, not proof of inference. Unknown is not a fallback model.';
    if(d.approvedForSelected&&d.status==='approved'&&d.link?.taskRevision===d.taskRevision){
      taskBrief.textContent+='\n\nFor a future explicitly requested Codex run in this same conversation, supply agy_task: '+JSON.stringify({taskId:d.taskId,taskRevision:d.taskRevision,linkCount:d.linkCount})+' with sandbox '+(d.mode==='review'?'read-only':'workspace-write')+(d.link.threadId===null?' and a fresh thread.':' and exact owned thread '+d.link.threadId+'.')+' This is not a dispatch; the bridge still checks current mode, dependencies and approval.';
    }
    el('revise-deps').value=d.dependsOn.join(', ');
    for(const k of taskFields)el('revise-'+k).value=d[k]??d.intake?.[k]??'';
    linkThread.append(new Option('Fresh thread (no existing binding)','fresh'));
    if(d.mode==='write')for(const id of chosen()?.ownedThreadIds??[])linkThread.append(new Option(id,'owned:'+id));
    notice.textContent='Current task detail loaded. No task has been approved or started.';
  });
});
linkButton.addEventListener('click',()=>{
  const args=taskSelection(),s=chosen(),d=taskDetail;
  if(!args||!s?.governanceEnabled||!d||Object.keys(args).some(k=>d[k]!==args[k]))return;
  const value=linkThread.value,threadId=value==='fresh'?null:value.startsWith('owned:')?value.slice(6):undefined;
  const notes=Object.fromEntries(linkFields.map(k=>[k,el('link-'+k).value.trim()]));
  if(threadId===undefined||(threadId!==null&&(!s.ownedThreadIds.includes(threadId)||d.mode!=='write'))||linkFields.some(k=>!notes[k])){
    notice.textContent='Choose a thread explicitly and complete all handoff notes.';return;
  }
  return act(async()=>{
    const result=await request('panel_link_task',{...args,threadId,...notes});
    if(result.taskId!==args.taskId||result.linkCount!==args.linkCount+1||result.link?.conversationId!==args.conversationId||result.link?.taskRevision!==args.taskRevision)throw Error('Unexpected association');
    clearTasks();notice.textContent='Association saved. Fresh approval required. Reload task summaries.';
  });
});
approveButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.association!=='selected'||d.link?.taskRevision!==args.taskRevision)return;
  return act(async()=>{
    const result=await request('panel_approve_task',args);
    if(result.taskId!==args.taskId||result.approval?.source!=='local-confirmed-governance'||result.approval.conversationId!==args.conversationId||result.approval.revision!==args.taskRevision||result.approval.linkCount!==args.linkCount)throw Error('Unexpected approval');
    clearTasks();notice.textContent='Exact task scope approved. No task was started. Reload task summaries.';
  });
});
reviseButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k]))return;
  const raw=el('revise-deps').value.trim(),parts=raw?raw.split(',').map(x=>x.trim()):[],dependsOn=parts.map(Number);
  const fields=[...taskFields,'reason'],brief=Object.fromEntries(fields.map(k=>[k,el('revise-'+k).value.trim()]));
  if(parts.some((x,i)=>!/^\d+$/.test(x)||!Number.isSafeInteger(dependsOn[i])||dependsOn[i]<=0)||fields.some(k=>!brief[k])){
    notice.textContent='Complete the revised scope and use positive integer prerequisite IDs.';return;
  }
  return act(async()=>{
    const result=await request('panel_revise_task',{...args,dependsOn,...brief});
    if(result.taskId!==args.taskId||result.taskRevision!==args.taskRevision+1||result.linkCount!==args.linkCount||result.status!=='planned')throw Error('Unexpected revision');
    clearTasks();notice.textContent='Scope revised. Prior approval is invalid. Reload summaries, associate and approve the new revision.';
  });
});
acceptButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail,r=d?.runtime;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.status!=='completed'||r?.terminal?.status!=='completed')return;
  const reviewed=evaluation.value.trim();
  if(!reviewed){notice.textContent='Enter your own evaluation of all required checks.';return;}
  return act(async()=>{
    const result=await request('panel_accept_task',{...args,reservationId:r.reservationId,threadId:r.terminal.threadId,turnId:r.terminal.turnId,evaluation:reviewed});
    if(result.taskId!==args.taskId||result.taskRevision!==args.taskRevision||result.reservationId!==r.reservationId||result.status!=='accepted')throw Error('Unexpected acceptance');
    clearTasks();notice.textContent='Human evaluation recorded. Reload task summaries.';
  });
});
orphanButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail,r=d?.runtime;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.status!=='dispatching'||!r||r.checkpoint||r.terminal||r.orphanCancelled)return;
  return act(async()=>{
    const result=await request('panel_cancel_orphan',{...args,reservationId:r.reservationId});
    if(result.taskId!==args.taskId||result.reservationId!==r.reservationId||result.status!=='cancelled')throw Error('Unexpected reconciliation');
    clearTasks();notice.textContent='Orphan intent cancelled. No terminal result or acceptance inferred. Reload summaries.';
  });
});
archiveButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.association!=='selected'||!['accepted','failed','cancelled'].includes(d.status))return;
  const summary=archiveSummary.value.trim();
  if(!summary){notice.textContent='Enter an archive summary.';return;}
  return act(async()=>{
    const result=await request('panel_archive_task',{...args,summary});
    if(result.taskId!==args.taskId||result.taskRevision!==args.taskRevision||result.linkCount!==args.linkCount||result.archivedFrom!==d.status||result.status!=='archived')throw Error('Unexpected archive result');
    clearTasks();notice.textContent='Existing outcome archived. No host conversation was changed. Reload summaries.';
  });
});
planTask.addEventListener('click',()=>{
  const s=chosen(),snapshot=taskSnapshot;
  if(!s||!snapshot||snapshot.conversationId!==s.conversationId||snapshot.policyRevision!==s.revision||!s.governanceEnabled)return;
  const lane=el('task-lane').value.trim(),mode=el('task-mode').value,raw=el('task-deps').value.trim();
  const parts=raw?raw.split(',').map(x=>x.trim()):[];
  const dependsOn=parts.map(Number);
  const brief=Object.fromEntries(taskFields.map(k=>[k,el('task-'+k).value.trim()]));
  if(!/^[a-zA-Z0-9_-]{1,64}$/.test(lane)||!['write','review'].includes(mode)||
     parts.some((x,i)=>!/^\d+$/.test(x)||!Number.isSafeInteger(dependsOn[i])||dependsOn[i]<=0)||
     !taskFields.every(k=>brief[k])){
    notice.textContent='Complete every field and use positive integer prerequisite IDs.';return;
  }
  return act(async()=>{
    const data=await request('panel_plan_task',{conversationId:s.conversationId,policyRevision:s.revision,sequence:snapshot.sequence,lane,mode,dependsOn,...brief});
    if(data.conversationId!==s.conversationId||data.status!=='planned'||data.linkCount!==0)throw Error('Unexpected plan result');
    clearTasks();notice.textContent='Registered planned task #'+data.taskId+'. Not approved or started. Reload task summaries.';
  });
});
thread.addEventListener('change', () => { threadStatus.textContent = ''; render(); });
readStatus.addEventListener('click', () => {
  const s = chosen(), id = thread.value;
  if (!s || !s.ownedThreadIds.includes(id)) return;
  return act(async () => {
    threadStatus.textContent = '';
    const result = await request('panel_thread_status', { conversationId: s.conversationId, revision: s.revision, threadId: id });
    if (result.conversationId !== s.conversationId || result.revision !== s.revision || result.threadId !== id || result.liveStatus !== 'unknown') throw Error('Unexpected response');
    threadStatus.textContent = [
      'Advisory stored observation (not live process status)',
      'Thread: ' + id, 'Turn: ' + (result.turnId ?? '(none)'),
      'Reservation: ' + result.reservationState, 'Observation: ' + result.observation,
      'Observed terminal result: ' + (result.observedTerminalStatus ?? '(not established)'),
      'No work was resumed or released.'
    ].join('\n');
    notice.textContent = 'Stored status inspected. Refresh the list for a new reservation snapshot.';
  });
});
model.addEventListener('change', fillEfforts);
effort.addEventListener('change', render);
save.addEventListener('click', () => {
  const s = chosen(), m = chosenModel(), e = effort.value;
  if (!s || !m || !m.efforts.includes(e)) return;
  const args = { conversationId: s.conversationId, revision: s.revision, model: m.model, effort: e };
  return act(async () => {
    const changed = await request('panel_set_model', args);
    if (changed.conversationId !== args.conversationId || changed.modelPreference?.model !== args.model ||
        changed.modelPreference?.effort !== args.effort) throw Error('Unexpected response');
    clearSnapshots();
    notice.textContent = 'Exact model and effort saved for ' + changed.conversationId + '. Show conversations again before further changes.';
  });
});
function change(mode) {
  const s = chosen();
  if (!s) return;
  return act(async () => {
    const changed = await request('panel_set_mode', { conversationId: s.conversationId, revision: s.revision, mode });
    if (changed.conversationId !== s.conversationId || changed.mode !== mode) throw Error('Unexpected response');
    Object.assign(s, changed);
    // The reservation label is only an earlier snapshot. Require another read.
    clearSnapshots();
    notice.textContent = 'Mode saved for ' + changed.conversationId + '. Show conversations again to inspect current state.';
  });
}
function changeGovernance(enabled) {
  const s = chosen();
  if (!s || s.governanceEnabled === enabled) return;
  return act(async () => {
    const changed = await request('panel_set_governance', { conversationId: s.conversationId, policyRevision: s.revision, enabled });
    if (changed.conversationId !== s.conversationId || changed.enabled !== enabled || changed.mode !== s.mode) throw Error('Unexpected response');
    clearSnapshots();
    notice.textContent = 'Task governance setting saved. Collaboration mode and existing work are unchanged. Show conversations again.';
  });
}
governanceOn.addEventListener('click', () => changeGovernance(true));
governanceOff.addEventListener('click', () => changeGovernance(false));
native.addEventListener('click', () => change('native'));
hybrid.addEventListener('click', () => change('hybrid'));
render();
app.connect().then(() => { connected = true; notice.textContent = 'Ready. Show observed conversations to choose one explicitly.'; render(); })
  .catch(() => { notice.textContent = 'Antigravity MCP Apps connection unavailable.'; });
