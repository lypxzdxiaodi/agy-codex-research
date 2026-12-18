import { App } from '@modelcontextprotocol/ext-apps';
import { PanelClientRequest } from './panel-client-request.mjs';
import { validSessions, filteredSessions, validCatalog, applySelectedMutation } from './panel-selection.mjs';
import { words } from './panel-words.mjs';
import { CLIENT_MS } from './interaction-budget.mjs';
const app = new App({ name: 'AGY Research Control', version: '0.3.0-preview.7' });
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
let failedConnection=false, manuallyLocalized=false, zh=false;
const tr=(en,cn=words[en])=>zh&&cn?cn:en;
let lastNotice='Connecting to Antigravity…';
const say=text=>{lastNotice=text;notice.textContent=tr(text)};
const filter=el('session-filter');
const clickKey=el('click-key')?.value;
let preview=null;
function clearPreview(){
  preview=null;el('excerpts').textContent='';el('inline-preview').hidden=true;
}
const historyButton=el('history'), sendHistory=el('handoff'), skipHistory=el('without-history'), cancelPending=el('cancel-pending');
let historyItems=[];
const selectedHistory=()=>historyItems.find(item=>item.key===select.value);
function localize(){
  document.documentElement.lang=zh?'zh-CN':'en';
  for(const node of staticTexts)node.textContent=tr(node.originalText);
  say(lastNotice);
  const current=select.value, currentModel=model.value, currentEffort=effort.value;
  fillSessionOptions(current);fillModels(currentModel,currentEffort);render();
}
const staticTexts=[];
for(const node of document.querySelectorAll('h2, summary, label, button, p, #task-mode option')){
  if(node.id&&['notice','step','details','request-clock','current-config','readiness','runtime-summary'].includes(node.id))continue;
  if(node.children.length===0){node.originalText=node.textContent;staticTexts.push(node);}
}
function hostLocale(){
  if(manuallyLocalized)return;
  const locale=app.getHostContext?.()?.locale??navigator.language;
  zh=typeof locale==='string'&&locale.toLowerCase().startsWith('zh');localize();
}
el('language').addEventListener('click',()=>{manuallyLocalized=true;zh=!zh;localize();});

const chosenModel = () => options.find(m => m.model === model.value);
const chosen = () => sessions.find(s => s.conversationId === select.value);
function displayTitle(data,id){
  const value=data.titles?.[id];
  return typeof value==='string'?value.replace(/[\p{C}\s]+/gu,' ').trim().slice(0,360):'';
}
function modeLabel(item){
  if(item.pending)return tr('Pending','待生效');
  if(item.mode==='hybrid')return tr('Hybrid','协作已开启');
  if(item.mode==='native')return tr('Native','原生 Gemini');
  return tr('Refresh','待刷新');
}
function showState(item){
  const box=el('session-state');
  box.hidden=!item;
  if(!item){box.textContent='';return}
  const profile=item.modelPreference;
  const hybrid=item.mode==='hybrid';
  const lines=[modeLabel(item),item.title];
  if(profile&&(hybrid||item.pending))lines.push(profile.model+' / '+profile.effort);
  if(hybrid&&!profile)lines.push(tr('Model required','尚未配置模型'));
  if(item.pending)lines.push(tr('Return to the original chat for the next request','等原会话下一次请求生效'));
  if(hybrid&&item.applied===false)lines.push(tr('Settings apply on next request','新配置待下次请求应用'));
  if(hybrid&&item.applied===true)lines.push(tr('Settings applied','配置已应用'));
  if(item.governanceEnabled)lines.push(tr('Governance on','任务治理已开启'));
  box.setAttribute('data-state',item.pending?'pending':item.mode);
  box.textContent=lines.filter(Boolean).join(' · ');
}
function render() {
  const s = chosen();
  const past=selectedHistory();
  showState(s??past);
  filter.hidden=!(sessions.length||historyItems.length);
  filter.placeholder=tr('Search title, workspace or ID','搜索标题、工作区或会话 ID');
  historyButton.disabled=!connected||busy;
  el('history-info').hidden=!historyItems.length;
  el('history-info').textContent=past?[new Date(past.updated).toLocaleString(),past.conversationId.slice(0,8)].join(' · '):
    tr('Select a chat to check its mode.','选择会话即可查看协作状态。');
  el('mode-switch').hidden=!!past;
  el('handoff-options').hidden=!past;
  cancelPending.hidden=!past?.pending;
  cancelPending.disabled=!past?.pending||busy||!connected;
  save.hidden=!!past;
  refresh.disabled = !connected || busy;
  models.disabled = !connected || busy;
  el('catalog-status').textContent=options.length
    ? tr(options.length+' available',options.length+' 个可用模型')
    : tr('No models loaded','未加载模型');
  models.textContent=options.length?tr('Refresh models','刷新模型'):tr('Load models','加载模型');
  el('model-fields').hidden=!options.length;
  filter.disabled=!connected||busy||!(sessions.length||historyItems.length);
  el('connection').textContent=connected?tr('Connected','已连接'):failedConnection?tr('Not connected — reopen the panel','未连接 — 请重新打开侧栏'):tr('Connecting to Antigravity…');
  const matches=s?.modelPreference&&options.some(m=>m.model===s.modelPreference.model&&m.efforts.includes(s.modelPreference.effort));
  el('step').textContent=!s?tr('1 · Select conversation','1 · 选择会话'):s.mode==='hybrid'&&(!s.modelPreference||(options.length&&!matches))?tr('2 · Configure collaboration','2 · 配置协作'):tr('3 · Ready','3 · 已就绪');
  native.setAttribute('aria-pressed',String(s?.mode==='native'));hybrid.setAttribute('aria-pressed',String(s?.mode==='hybrid'));
  el('current-config').textContent=s?tr(s.mode==='native'?'Native Gemini':'Gemini + Codex',s.mode==='native'?'原生 Gemini':'Gemini + Codex')+' · '+(s.modelPreference?s.modelPreference.model+' / '+s.modelPreference.effort:tr('Codex profile not set','尚未配置 Codex')):tr('Choose a conversation first','请先选择会话');
  el('readiness').textContent=!s?tr('No conversation selected.'):s.mode==='native'?tr('Ready for native Gemini.','原生 Gemini 已就绪。'):!s.modelPreference?tr('New Codex work blocked: save an exact model and effort.','禁止新 Codex 任务：请保存模型及推理强度。'):!options.length?tr('Saved profile; bridge revalidates before dispatch.','已有配置；桥接层派发前会再次校验。'):matches?tr('Hybrid configured; dispatch still requires current authorization.','协作已配置；派发仍须当前授权。'):tr('Saved profile not in this catalog; select a valid pair.','当前目录不包含已保存配置；请选择有效组合。');
  el('runtime-summary').textContent=!s?tr('Select a conversation to inspect status.','选择会话以查看状态。'):s.snapshotStale?tr('Ownership, reservation and task data require refresh and explicit selection.','线程归属、占用和任务数据待刷新，请重新选择。'):tr('Owned threads: ','所属线程：')+s.ownedThreadIds.length+' · '+tr('Reservation: ','占用：')+(s.reservation?.state??tr('none','无'));
  if(past){
    el('step').textContent=tr('Conversation status','会话状态');
    el('current-config').textContent=past.mode==='hybrid'||past.pending?tr('Optional: replace settings','可选操作 · 更新配置或重新交接'):tr('Choose a model and effort','选择模型和推理强度');
    el('readiness').textContent=past.governanceEnabled?tr('Governed work requires approval.','治理任务须先审批，不接收自动交接。'):tr('Selecting a chat makes no changes.','查看状态无需重新启用。');
  }
  select.disabled = !connected || busy || !(sessions.length||historyItems.length);
  const m = chosenModel();
  thread.disabled = !connected || busy || !s || !s.ownedThreadIds.length;
  readStatus.disabled = !connected || busy || !s || !s.ownedThreadIds.includes(thread.value);
  model.disabled = !connected || busy || !(s||past) || !options.length;
  effort.disabled = !connected || busy || !(s||past) || !m || !m.efforts.length;
  sendHistory.disabled=skipHistory.disabled=!past||effort.disabled||!m?.efforts.includes(effort.value);
  if(clickKey){
    if(preview&&(preview.key!==past?.key||preview.model!==m?.model||preview.effort!==effort.value))clearPreview();
    sendHistory.textContent=tr('Preview excerpts','预览交接片段');
    el('share-once').disabled=sendHistory.disabled||!preview;
    el('click-hint').textContent=tr('Direct clicks enabled. Model and mode changes save immediately.','已开启直接操作，切换模式和保存配置立即生效。');
  }
  save.disabled = !connected || busy || !s || !m || !m.efforts.includes(effort.value);
  native.disabled = !connected || busy || !s || s.mode === 'native';
  hybrid.disabled = !connected || busy || !s || s.mode === 'hybrid';
  governanceOn.disabled = !connected || busy || !s || !s.cwd || s.governanceEnabled !== false;
  governanceOff.disabled = !connected || busy || !s || s.governanceEnabled !== true;
  listTasks.disabled = !connected || busy || !s || !s.cwd || s.snapshotStale === true;
  const canPlan = connected && !busy && !s?.snapshotStale && s?.governanceEnabled === true && taskSnapshot?.conversationId === s.conversationId && taskSnapshot?.policyRevision === s.revision;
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
    tr('Conversation: ','会话：') + s.conversationId, tr('Workspace: ','工作区：') + (s.cwd ?? tr('(none)','（无）')),
    tr('Mode: ','模式：') + s.mode, tr('Revision: ','版本：') + s.revision,
    tr('Task governance: ','任务治理：') + (s.governanceEnabled === true ? tr('enabled','已启用') : tr('disabled','未启用')),
    tr('Codex profile: ','Codex 配置：') + (s.modelPreference ? s.modelPreference.model + ' / ' + s.modelPreference.effort : '(unset — new Codex work is blocked)'),
    s.snapshotStale ? tr('Ownership and reservation: refresh required','归属与占用：待刷新') : tr('Owned threads: ','所属线程：') + (s.ownedThreadIds.join(', ') || tr('(none)','（无）')) + '\n' + tr('Reservation: ','占用：') + (s.reservation?.state ?? tr('none','无'))
  ].join('\n') : past?past.conversationId:tr('No conversation selected.');
}
function fillSessionOptions(preserve='') {
  select.replaceChildren(new Option(tr('Choose a conversation'), ''));
  if(historyItems.length){
    const search=filter.value.trim().toLowerCase();
    for(const item of historyItems){
      const label=[modeLabel(item),item.title||item.opening,new Date(item.updated).toLocaleString(),item.conversationId.slice(0,8)].filter(Boolean).join(' · ');
      if(item.key===preserve||(label+' '+item.conversationId).toLowerCase().includes(search))select.append(new Option(label,item.key));
    }
    select.value=historyItems.some(item=>item.key===preserve)?preserve:'';
    return;
  }
  // Always keep the explicitly selected item visible until user changes it.
  const visible=filteredSessions(sessions,filter.value);
  if(preserve&&!visible.some(s=>s.conversationId===preserve)){
    const previous=sessions.find(s=>s.conversationId===preserve);if(previous)visible.unshift(previous);
  }
  for(const s of visible){
    const workspace=s.cwd??tr('(no workspace)','（无工作区）');
    select.append(new Option([modeLabel(s),s.title,workspace.split(/[\\/]/).filter(Boolean).pop()||workspace,s.conversationId.slice(0,8)].filter(Boolean).join(' · '),s.conversationId));
  }
  select.value=visible.some(s=>s.conversationId===preserve)?preserve:'';
}
function fill() {
  filter.value=''; fillSessionOptions();clearTasks(); fillThreads(); fillModels(); render();
}
filter.addEventListener('input',()=>{fillSessionOptions(select.value);render();});
function fillThreads() {
  thread.replaceChildren(new Option(tr('Choose a thread'), ''));
  for (const id of chosen()?.ownedThreadIds ?? []) thread.append(new Option(id, id));
  thread.value = ''; threadStatus.textContent = ''; render();
}
function fillEfforts(preserve='') {
  effort.replaceChildren(new Option(tr('Choose an effort'), ''));
  for (const e of chosenModel()?.efforts ?? []) effort.append(new Option(e, e));
  effort.value = typeof preserve==='string'&&chosenModel()?.efforts.includes(preserve)?preserve:''; render();
}
function fillModels(preserve=chosen()?.modelPreference?.model,preserveEffort=chosen()?.modelPreference?.effort) {
  model.replaceChildren(new Option(tr('Choose a model'), ''));
  for (const m of options) if (m.efforts.length) model.append(new Option(m.name===m.model?m.model:m.name + ' (' + m.model + ')', m.model));
  model.value = options.some(m=>m.model===preserve&&m.efforts.length)?preserve:''; fillEfforts(preserveEffort);
}
function retainConfiguration(before,response,kind,value){
  if(chosen()!==before)throw Error('Selection changed');
  const updated=applySelectedMutation(before,response,kind,value);
  sessions=sessions.map(s=>s===before?updated:s);
  const selectedModel=model.value,selectedEffort=effort.value;
  fillSessionOptions(updated.conversationId);clearTasks();fillThreads();fillModels(selectedModel,selectedEffort);render();
}
function clearTaskDetail(){
  taskDetail=null;taskBrief.textContent='';
  linkThread.replaceChildren(new Option(tr('Choose explicitly'),''));
  for(const k of linkFields)el('link-'+k).value='';
  for(const input of reviseInputs)input.value='';
  evaluation.value='';archiveSummary.value='';
}
function clearTasks() {
  clearTaskDetail();taskChoice.replaceChildren(new Option(tr('Choose a task'),''));
  taskSnapshot = null; taskList.textContent = '';
  for(const input of planInputs) input.value = '';
}
function clearSnapshots() {
  clearPreview();
  historyItems=[];
  sessions = []; options = []; catalog.textContent = ''; fill();
}
const cancelRequest=el('cancel-request'),requestClock=el('request-clock');
const stageMessages={
  sent:clickKey?'Processing…':'Request sent. Waiting for local confirmation (window visibility not verified).',
  received:clickKey?'Processing…':'Server received the request. Waiting for local confirmation (window visibility not verified).',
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
  onStage:stage=>{say(stageMessages[stage])}
});
async function request(name,args){return clientRequest.run(name,clickKey?{...args,clickKey}:args)}
cancelRequest.addEventListener('click',()=>clientRequest.cancel());
function closePanel(){
  clientRequest.cancel();
  clearSnapshots();
}
app.onteardown=async()=>{closePanel();return {}};
window.addEventListener('pagehide',closePanel);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')closePanel()});
async function act(fn,{catalogOnly=false}={}) {
  if (!connected || busy) return;
  busy = true; say(stageMessages.sent); render();
  cancelRequest.hidden=false;cancelRequest.disabled=false;requestClock.hidden=false;
  const started=performance.now();
  const tick=()=>{requestClock.textContent=tr('Request deadline: ','请求剩余时间：')+Math.max(0,Math.ceil((CLIENT_MS-(performance.now()-started))/1000))+' s'};
  tick();const timer=setInterval(tick,250);
  try { await fn(); }
  catch(error) {
    if(!catalogOnly)clearSnapshots();
    say(errorMessages[error?.category]??errorMessages.invalid_response);
  }
  finally { clearInterval(timer);cancelRequest.hidden=true;cancelRequest.disabled=true;requestClock.hidden=true;busy = false; render(); }
}
function showCatalog(items){
  if(!validCatalog(items))throw Error('Unexpected catalog');
  catalog.textContent=items.map(m=>m.model+' · '+m.efforts.join(', ')).join('\n');
  options=items.filter(m=>m.efforts.length);
}
refresh.addEventListener('click', () => act(async () => {
  historyItems=[];
  const data = await request('panel_list', {includeModels:true});
  if (!validSessions(data)) throw Error('Unexpected response');
  sessions = data.conversations.map(s=>({...s,title:displayTitle(data,s.conversationId)})); showCatalog(validCatalog(data.models)?data.models:[]); fill();
  if(sessions.length&&!options.length){say('Catalog unavailable. Retry Load models.');return}
  say(sessions.length ? 'Choose the exact conversation. Nothing has been changed.' : 'No observed conversations. Use the conversation once so the host hook can observe it.');
}));
models.addEventListener('click', () => act(async () => {
  const data = await request('panel_models', {});
  showCatalog(data.models); fillModels();
  if(!options.length){say('Catalog unavailable. Retry Load models.');return}
  say(clickKey?'Select a model and effort.':'Catalog loaded. Explicitly select a model and effort, then save with local confirmation. Nothing has changed.');
},{catalogOnly:true}));
historyButton.addEventListener('click',()=>act(async()=>{
  const data=await request('panel_history',{});
  if(!Array.isArray(data.items)||data.items.length>200)throw Error('Unexpected history');
  const ids=new Set();
  const items=data.items.map(({key,conversationId,updated,pending,mode,applied,modelPreference,governanceEnabled})=>{
    if(![key,conversationId].every(x=>typeof x==='string'&&/^[0-9a-f-]{36}$/.test(x))||
       ids.has(key)||!Number.isSafeInteger(updated)||typeof pending!=='boolean')throw Error('Invalid item');
    ids.add(key);
    const opening=data.openings?.[key];
    if(mode!==undefined&&!['native','hybrid'].includes(mode))throw Error('Invalid mode');
    if(modelPreference&&(typeof modelPreference.model!=='string'||typeof modelPreference.effort!=='string'))throw Error('Invalid profile');
    return {key,conversationId,updated,pending,mode,applied,modelPreference,governanceEnabled,
      title:displayTitle(data,conversationId),opening:typeof opening==='string'?opening.slice(0,84):''};
  });
  sessions=[];historyItems=items;showCatalog(validCatalog(data.models)?data.models:[]);fill();
  say(!items.length?'No local transcripts found.':options.length?'Choose an existing Gemini chat.':'Catalog unavailable. Retry Load models.');
}));
function prepareHistory(action){
  const item=selectedHistory();
  if(!item)return;
  const args={key:item.key,action};
  if(action!=='cancel')Object.assign(args,{model:model.value,effort:effort.value});
  if(action==='handoff'&&clickKey){
    if(!preview||preview.key!==args.key||preview.model!==args.model||preview.effort!==args.effort)return;
    args.previewId=preview.previewId;
  }
  return act(async()=>{
    const result=await request('panel_prepare',args);
    if(action==='preview'){
      if(item!==selectedHistory()||result.conversationId!==item.conversationId||
         typeof result.previewId!=='string'||typeof result.excerpts!=='string'||!result.excerpts||result.excerpts.length>3200)
        throw Error('Missing private preview');
      preview={key:item.key,model:args.model,effort:args.effort,previewId:result.previewId};
      el('excerpts').textContent=result.excerpts;
      el('inline-preview').hidden=false;
      say('Review the excerpts or enable without sharing.');
      return;
    }
    if(result.conversationId!==item.conversationId||!(action==='cancel'?result.status==='cancelled':['pending','enabled'].includes(result.status)))throw Error('Invalid receipt');
    clearSnapshots();
    say(result.status==='pending'?'Setup pending. Send your next real task in the original chat within 24 hours.':
      result.status==='enabled'?'Hybrid enabled for this chat. Return to it for your next task.':'Pending setup cancelled.');
  },{catalogOnly:true});
}
sendHistory.addEventListener('click',()=>prepareHistory(clickKey?'preview':'handoff'));
el('share-once').addEventListener('click',()=>prepareHistory('handoff'));
skipHistory.addEventListener('click',()=>prepareHistory('enable'));
cancelPending.addEventListener('click',()=>prepareHistory('cancel'));
select.addEventListener('change', () => { clearTasks(); fillThreads(); fillModels();say(selectedHistory()||chosen()?'Check the selected conversation and profile.':'Choose the exact conversation. Nothing has been changed.'); });
listTasks.addEventListener('click', () => {
  const s=chosen(); if(!s||s.snapshotStale) return;
  return act(async()=>{
    clearTasks();
    const data=await request('panel_tasks',{conversationId:s.conversationId,policyRevision:s.revision});
    if(data.conversationId!==s.conversationId||data.policyRevision!==s.revision||!Number.isSafeInteger(data.sequence)||!Array.isArray(data.tasks))throw Error('Unexpected task snapshot');
    taskSnapshot=data;
    for(const t of data.tasks)taskChoice.append(new Option('#'+t.taskId+' r'+t.taskRevision+' | '+t.status+' | '+t.goal,String(t.taskId)));
    taskList.textContent=data.tasks.map(t=>'#'+t.taskId+' r'+t.taskRevision+' | '+t.status+' | '+t.mode+' | '+t.lane+' | deps: '+(t.dependsOn.join(', ')||'none')+' | link '+t.linkCount+' ('+t.association+') | '+t.goal).join('\n')||'No registered tasks.';
    say('Task summaries loaded. Registration is planning only.');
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
    linkThread.append(new Option(tr('Fresh thread (no existing binding)'),'fresh'));
    if(d.mode==='write')for(const id of chosen()?.ownedThreadIds??[])linkThread.append(new Option(id,'owned:'+id));
    say('Current task detail loaded. No task has been approved or started.');
  });
});
linkButton.addEventListener('click',()=>{
  const args=taskSelection(),s=chosen(),d=taskDetail;
  if(!args||!s?.governanceEnabled||!d||Object.keys(args).some(k=>d[k]!==args[k]))return;
  const value=linkThread.value,threadId=value==='fresh'?null:value.startsWith('owned:')?value.slice(6):undefined;
  const notes=Object.fromEntries(linkFields.map(k=>[k,el('link-'+k).value.trim()]));
  if(threadId===undefined||(threadId!==null&&(!s.ownedThreadIds.includes(threadId)||d.mode!=='write'))||linkFields.some(k=>!notes[k])){
    say('Choose a thread explicitly and complete all handoff notes.');return;
  }
  return act(async()=>{
    const result=await request('panel_link_task',{...args,threadId,...notes});
    if(result.taskId!==args.taskId||result.linkCount!==args.linkCount+1||result.link?.conversationId!==args.conversationId||result.link?.taskRevision!==args.taskRevision)throw Error('Unexpected association');
    clearTasks();say('Association saved. Fresh approval required. Reload task summaries.');
  });
});
approveButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.association!=='selected'||d.link?.taskRevision!==args.taskRevision)return;
  return act(async()=>{
    const result=await request('panel_approve_task',args);
    if(result.taskId!==args.taskId||result.approval?.source!=='local-confirmed-governance'||result.approval.conversationId!==args.conversationId||result.approval.revision!==args.taskRevision||result.approval.linkCount!==args.linkCount)throw Error('Unexpected approval');
    clearTasks();say('Exact task scope approved. No task was started. Reload task summaries.');
  });
});
reviseButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k]))return;
  const raw=el('revise-deps').value.trim(),parts=raw?raw.split(',').map(x=>x.trim()):[],dependsOn=parts.map(Number);
  const fields=[...taskFields,'reason'],brief=Object.fromEntries(fields.map(k=>[k,el('revise-'+k).value.trim()]));
  if(parts.some((x,i)=>!/^\d+$/.test(x)||!Number.isSafeInteger(dependsOn[i])||dependsOn[i]<=0)||fields.some(k=>!brief[k])){
    say('Complete the revised scope and use positive integer prerequisite IDs.');return;
  }
  return act(async()=>{
    const result=await request('panel_revise_task',{...args,dependsOn,...brief});
    if(result.taskId!==args.taskId||result.taskRevision!==args.taskRevision+1||result.linkCount!==args.linkCount||result.status!=='planned')throw Error('Unexpected revision');
    clearTasks();say('Scope revised. Prior approval is invalid. Reload summaries, associate and approve the new revision.');
  });
});
acceptButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail,r=d?.runtime;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.status!=='completed'||r?.terminal?.status!=='completed')return;
  const reviewed=evaluation.value.trim();
  if(!reviewed){say('Enter your own evaluation of all required checks.');return;}
  return act(async()=>{
    const result=await request('panel_accept_task',{...args,reservationId:r.reservationId,threadId:r.terminal.threadId,turnId:r.terminal.turnId,evaluation:reviewed});
    if(result.taskId!==args.taskId||result.taskRevision!==args.taskRevision||result.reservationId!==r.reservationId||result.status!=='accepted')throw Error('Unexpected acceptance');
    clearTasks();say('Human evaluation recorded. Reload task summaries.');
  });
});
orphanButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail,r=d?.runtime;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.status!=='dispatching'||!r||r.checkpoint||r.terminal||r.orphanCancelled)return;
  return act(async()=>{
    const result=await request('panel_cancel_orphan',{...args,reservationId:r.reservationId});
    if(result.taskId!==args.taskId||result.reservationId!==r.reservationId||result.status!=='cancelled')throw Error('Unexpected reconciliation');
    clearTasks();say('Orphan intent cancelled. No terminal result or acceptance inferred. Reload summaries.');
  });
});
archiveButton.addEventListener('click',()=>{
  const args=taskSelection(),d=taskDetail;
  if(!args||!d||Object.keys(args).some(k=>d[k]!==args[k])||d.association!=='selected'||!['accepted','failed','cancelled'].includes(d.status))return;
  const summary=archiveSummary.value.trim();
  if(!summary){say('Enter an archive summary.');return;}
  return act(async()=>{
    const result=await request('panel_archive_task',{...args,summary});
    if(result.taskId!==args.taskId||result.taskRevision!==args.taskRevision||result.linkCount!==args.linkCount||result.archivedFrom!==d.status||result.status!=='archived')throw Error('Unexpected archive result');
    clearTasks();say('Existing outcome archived. No host conversation was changed. Reload summaries.');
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
    say('Complete every field and use positive integer prerequisite IDs.');return;
  }
  return act(async()=>{
    const data=await request('panel_plan_task',{conversationId:s.conversationId,policyRevision:s.revision,sequence:snapshot.sequence,lane,mode,dependsOn,...brief});
    if(data.conversationId!==s.conversationId||data.status!=='planned'||data.linkCount!==0)throw Error('Unexpected plan result');
    clearTasks();notice.textContent=tr('Registered planned task #','已登记计划任务 #')+data.taskId+tr('. Not approved or started. Reload task summaries.','。未批准或启动。请刷新摘要。');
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
    say('Stored status inspected. Refresh the list for a new reservation snapshot.');
  });
});
model.addEventListener('change',()=>fillEfforts());
effort.addEventListener('change', render);
save.addEventListener('click', () => {
  const s = chosen(), m = chosenModel(), e = effort.value;
  if (!s || !m || !m.efforts.includes(e)) return;
  const args = { conversationId: s.conversationId, revision: s.revision, model: m.model, effort: e };
  return act(async () => {
    const changed = await request('panel_set_model', args);
    retainConfiguration(s,changed,'model',{model:args.model,effort:args.effort});
    say('Model and effort saved. Refresh and reselect for current execution status.');
  });
});
function change(mode) {
  const s = chosen();
  if (!s) return;
  return act(async () => {
    const changed = await request('panel_set_mode', { conversationId: s.conversationId, revision: s.revision, mode });
    retainConfiguration(s,changed,'mode',mode);
    say('Mode saved. Refresh and reselect for current execution status.');
  });
}
function changeGovernance(enabled) {
  const s = chosen();
  if (!s || s.governanceEnabled === enabled) return;
  return act(async () => {
    const changed = await request('panel_set_governance', { conversationId: s.conversationId, policyRevision: s.revision, enabled });
    retainConfiguration(s,changed,'governance',enabled);
    say('Governance saved; collaboration and existing work are unchanged. Refresh and reselect for task data.');
  });
}
governanceOn.addEventListener('click', () => changeGovernance(true));
governanceOff.addEventListener('click', () => changeGovernance(false));
native.addEventListener('click', () => change('native'));
hybrid.addEventListener('click', () => change('hybrid'));
hostLocale();render();
app.connect().then(() => { connected = true; hostLocale(); say('Ready. Show observed conversations to choose one explicitly.'); render(); })
  .catch(() => { failedConnection=true; say('Antigravity MCP Apps connection unavailable.'); render(); });
