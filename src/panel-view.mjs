import { App } from '@modelcontextprotocol/ext-apps';
import { PanelClientRequest } from './panel-client-request.mjs';
import { validSessions, filteredSessions, validCatalog, applySelectedMutation } from './panel-selection.mjs';
import { words } from './panel-words.mjs';
import { CLIENT_MS } from './interaction-budget.mjs';
const app = new App({ name: 'AGY Research Control', version: '0.3.0-preview.11' });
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
let usageView=null,usageSerial=0,usageResult=null,usageLimits=null,usageLoading=false;
let watchTimer=null,watching=false,deliveryBusy=false,watchEpoch=0;
const previousUsage=new Map();
const priorLimits=new Map();
const currentItem=()=>chosen()??selectedHistory();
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
let health=null,checking=false;
function drawWorkspace(){
  el('workspace-title').textContent=tr('Workspace','工作区状态');
  el('diagnose').textContent=tr('Check again','重新检查');
  el('diagnose').disabled=busy||checking;
  const r=health;
  const status={completed:tr('Completed','已完成'),failed:tr('Failed','失败'),interrupted:tr('Interrupted','已中断')}[r?.status];
  const lines={
    free:tr('Available · no conflicting reservation','可用 · 没有冲突占用'),
    other:tr('Another chat holds this workspace. Inspect its panel.','其他会话占用了此工作区，请切到对应会话检查。'),
    live:tr('Original process may be running. Check progress before retrying.','原进程可能仍在运行，请查看进度，勿重复派发。'),
    legacy:tr('Older task without process evidence. Verify offline before clearing.','旧版任务缺少进程记录，需离线核查。请勿删除锁文件。'),
    unbound:tr('No bound turn. Verify offline.','派发时断开，缺少回合编号，需离线核查。'),
    unverified:tr('No matching terminal evidence. Keep the reservation.','未找到同一回合的结束证据，保留占用。'),
    ready:[status,tr('Old reservation · verify all writers','旧任务仍占用 · 请核实所有写入任务'),r?.cwd,r?.threadId,r?.turnId,
      clickKey?tr('Clearing ends automatic delivery. No task will restart.','清理会结束自动接续，不会重跑任务。'):tr('Direct panel access required.','需开启面板直连。')].filter(Boolean).join('\n'),
    settled:tr('Cleared. Verify previous outputs before continuing.','占用已清理，请先核对已有结果再继续。'),
    error:tr('Unable to verify. Reload conversations and check again.','无法核实，请重新加载会话后检查。')
  };
  el('diagnosis').textContent=checking?tr('Checking…','正在核对…'):lines[r?.state]??'';
  el('release').hidden=checking||!clickKey||!r?.ticket;
  el('stopped-label').textContent=tr('I verified local and remote writers have stopped.','我已核实本地及远端写入任务均已停止');
  el('settle').textContent=tr('Clear this reservation','清理本次占用');
  el('settle').disabled=busy||checking||!r?.ticket||!el('stopped').checked;
}
async function diagnose(release=false){
  const conversationId=currentItem()?.conversationId,view=usageView,serial=usageSerial;
  if(checking||!view||!conversationId)return;
  const args={view,conversationId};
  if(release){
    if(!health?.ticket||!clickKey||!el('stopped').checked)return;
    Object.assign(args,{ticket:health.ticket,clickKey,writersStopped:true});
  }
  checking=true;health=null;el('stopped').checked=false;drawWorkspace();
  try{
    const r=await app.callServerTool({name:'panel_recovery',arguments:args},{timeout:30000});
    if(serial!==usageSerial||conversationId!==currentItem()?.conversationId)return;
    health=r?._meta?.recovery??{state:'error'};
    if(health.state==='settled'){refreshUsage();return}
  }catch{if(serial===usageSerial)health={state:'error'}}
  finally{if(serial===usageSerial){checking=false;drawWorkspace()}}
}
el('diagnose').addEventListener('click',()=>diagnose());
el('stopped').addEventListener('change',drawWorkspace);
el('settle').addEventListener('click',()=>diagnose(true));
function resetUsage(){
  health=null;checking=false;el('stopped').checked=false;el('release').hidden=true;
  stopWatching();deliveryBusy=false;
  el('auto-config').open=false;el('flow-state').textContent='';
  for(const [k,n] of Object.entries({wakes:8,stages:10,retries:3,chars:1500}))el('auto-'+k).value=String(n);
  el('auto-checkpoints').checked=true;
  el('delivery-note').textContent=el('cold-input').textContent='';
  el('delivery-box').hidden=true;
  usageSerial++;usageResult=usageLimits=null;usageLoading=false;
  for(const k of ['usage-status','usage-trend','usage-delta','usage-caption','g-label','c-label','g-window','c-window',
    'g-in','g-cache','g-out','c-in','c-cache','c-out'])el(k).textContent='';
  el('usage').hidden=true;
}
function restoreUsage(data,prior){
  resetUsage();usageView=data.usageView;
  if(!prior||!usageView)return;
  // Preserve only an explicit selection in this same picker after refresh.
  const matches=[...sessions,...historyItems].filter(x=>x.conversationId===prior);
  if(matches.length!==1)return;
  select.value=matches[0].key??prior;
  fillThreads();fillModels();refreshUsage();
}
function refreshUsage(){
  resetUsage();
  const conversationId=currentItem()?.conversationId,view=usageView,serial=usageSerial;
  if(!view||!conversationId)return;
  usageLoading=true;renderUsage();void diagnose();
  const current=()=>serial===usageSerial&&currentItem()?.conversationId===conversationId;
  const read=async scope=>{
    try{
      const r=await app.callServerTool({name:'panel_usage',arguments:{view,conversationId,scope}},{timeout:25000});
      if(!current()||r?.isError||!r?._meta?.snapshot)return;
      const value=r._meta.snapshot;
      if(scope==='limits'){
        const changes={};
        for(const k of ['gemini','codex']){
          const provider=value[k],w=provider?.windows?.find(x=>x.minutes===10080);
          if(!w||provider.stale||!w.reset)continue;
          const previous=priorLimits.get(k);
          if(previous?.reset===w.reset&&previous.group===w.group&&previous.at<provider.at&&w.used>=previous.used)
            changes[k]=Math.round((w.used-previous.used)*100)/100;
          priorLimits.set(k,{...w,at:provider.at});
        }
        usageLimits={...value,changes};
      }
      else{
        if(!value.gemini?.session||!value.codex?.session)return;
        const previous=previousUsage.get(conversationId);
        usageResult={...value,previous};
        previousUsage.set(conversationId,{gemini:value.gemini.session,codex:value.codex.session});
      }
      renderUsage();
    }catch{/* unavailable never means zero */}
  };
  Promise.all([read('session'),read('limits')]).finally(()=>{
    if(current()){usageLoading=false;renderUsage()}
  });
}
const nfmt=n=>Number.isSafeInteger(n)?n.toLocaleString():'—';
const when=t=>new Date(t).toLocaleString(zh?'zh-CN':'en-GB',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
function renderLimit(key,provider,name){
  const windows=provider?.windows??[],weekly=windows.find(w=>w.minutes===10080);
  const bar=el(key+'-bar'),label=el(key+'-label');
  bar.hidden=!weekly;
  const warn=weekly?.used>=80;
  if(weekly){bar.value=weekly.used;bar.setAttribute('data-warn',warn?'yes':'no')}
  label.textContent=name+' · '+tr('Account week','账号周额度')+' '+(weekly?
    (warn?'⚠ ':'')+tr('used ','已用 ')+weekly.used+'%':'—');
  const details=[];
  if(provider?.stale)details.push(tr('Refresh failed · previous snapshot','刷新失败 · 上次快照'));
  const change=usageLimits?.changes?.[key==='g'?'gemini':'codex'];
  if(typeof change==='number')details.push(tr('Account change +','账号较上次 +')+change+tr(' pp',' 个百分点'));
  for(const w of windows){
    const windowName=w.minutes===10080?tr('Week','本周'):w.minutes%60===0?w.minutes/60+'h':w.minutes+' min';
    details.push([w.group,windowName,tr('left ','剩余 ')+Math.round((100-w.used)*10)/10+'%',
      w.reset?when(w.reset)+tr(' reset',' 重置'):''].filter(Boolean).join(' · '));
  }
  if(provider?.at)details.push(tr('Checked ','查询于 ')+when(provider.at));
  el(key+'-window').textContent=details.join('\n')||(usageLoading?tr('Checking…','查询中…'):tr('Unavailable','暂无可用额度数据'));
}
function renderUsage(){
  if(!usageView||!currentItem()){el('usage').hidden=true;return}
  el('usage').hidden=false;el('usage-refresh').disabled=busy||usageLoading;
  drawWorkspace();
  const chooser=el('usage-period');
  if(chooser.options)for(const [i,text] of [tr('Entire chat','本会话累计'),tr('Today','今天'),tr('Last 7 days','近 7 天')].entries())chooser.options[i].textContent=text;
  const period=chooser.value||'session';
  el('input-label').textContent=tr('Input','输入');el('cache-label').textContent=tr('Cached','缓存');el('output-label').textContent=tr('Output','输出');
  const v=usageResult;
  renderDelivery(v);
  const states={none:tr('No recorded dispatch','暂无派发记录'),denied:tr('Authorization denied','授权失败'),
    reconciled:tr('Cleared · check previous outputs','已清理占用 · 请先核对已有结果'),
    authorizing:tr('Authorizing','等待授权校验'),unconfirmed:tr('Dispatch not confirmed','派发未确认'),
    starting:tr('Starting','正在启动'),running:tr('Reservation recorded','任务占用已登记'),completed:tr('Last turn completed','上次执行完成'),
    uncertain:tr('Check execution state','执行状态待核实'),aborted:tr('Last turn interrupted','上次执行已中断'),owned:tr('Linked thread','已关联线程')};
  el('usage-status').textContent=v?'Codex · '+(states[v.status]??'—')+' · '+v.threads+tr(' threads',' 个线程'):
    usageLoading?tr('Checking…','查询中…'):tr('Refresh conversation list','请重新载入会话列表');
  const trend=[],delta=[];
  for(const [k,key,name] of [['g','gemini','Gemini'],['c','codex','Codex']]){
    const m=v?.[key],b=m?.session?.requests?m[period]:null;
    for(const [suffix,field] of [['in','input'],['cache','cached'],['out','output']])el(k+'-'+suffix).textContent=nfmt(b?.[field]);
    if(b){
      const den=b.input+(k==='g'?b.cached:0);
      const rate=den?Math.round(b.cached/den*1000)/10+'%':'—';
      const peak=Math.max(1,...m.trend);
      const bars=m.trend.map(x=>'▁▂▃▄▅▆▇█'[Math.round(x/peak*7)]).join('');
      trend.push(name+' · '+tr('cache share ','缓存占比 ')+rate+'\n'+bars+'  '+m.trend.map(nfmt).join(' / '));
      const old=v.previous?.[key];
      if(old&&m.session.input>=old.input&&m.session.output>=old.output&&m.session.cached>=old.cached){
        delta.push(name+'  +'+[m.session.input-old.input,m.session.cached-old.cached,m.session.output-old.output].map(nfmt).join(' / +'));
      }
    }
    if(m?.partial)delta.push(name+tr(' · partial data',' · 记录不全'));
    renderLimit(k,usageLimits?.[key],name);
  }
  el('usage-delta').textContent=(delta.length?tr('Since refresh · input / cached / output','较上次刷新 · 输入 / 缓存 / 输出')+'\n'+delta.join('\n')+'\n':'')+
    (v?tr('Local snapshot ','本地统计 ')+when(v.at):'');
  el('usage-trend').textContent=tr('Daily output · oldest first','每日输出 · 从早到晚')+'\n'+trend.join('\n')+
    tr('\nGemini cache ÷ (input + cache) is an estimate. Codex cache is included in input.','\nGemini 缓存占比按缓存 ÷（输入 + 缓存）估算。Codex 输入已含缓存。');
  el('usage-caption').textContent=tr('Account limits include other chats. Exact per-chat quota share unavailable. — means no evidence.','账号额度包含其他会话，无法精确拆分单个会话占比。— 表示缺少记录。');
}
const deliveryModes=['standard','economy','background'];
function renderDelivery(v){
  const cold=v?.gemini?.coldToday;
  el('cold-input').textContent=cold?.requests? (cold.input>=100000?'⚠ ':'')+
    tr('Today without cache hits · ','今日缓存读取为零 · ')+cold.requests+tr(' calls · ',' 次 · ')+nfmt(cold.input)+
    tr(' input tokens',' 输入 Token')+(cold.input>=100000?tr(' · Consider a shorter handoff',' · 建议精简交接或另开短会话'):''):'';
  el('delivery-box').hidden=!v?.hybrid;
  if(!v?.hybrid)return;
  const locked=busy||deliveryBusy||usageLoading;
  renderFlow(v,locked);
  const labels=[tr('Standard','标准'),tr('Economy','节省额度'),tr('Background','Codex 主导')];
  for(const [i,mode] of deliveryModes.entries()){
    const b=el('delivery-'+mode);
    b.textContent=labels[i];b.disabled=locked||!clickKey||v.delivery===mode;
    b.setAttribute('aria-pressed',String(v.delivery===mode));
  }
  el('delivery-help').textContent=({standard:tr('Detailed tool reports.','详细工具报告，适合逐步核对。'),
    economy:tr('One assignment, short report. Default wait 4 min.','一次派发，精简回报。默认等 4 分钟，超时继续执行。'),
    background:tr('Return immediately. Keep Antigravity open.','派发即返回。请保持 Antigravity 运行，在这里查看结果。')})[v.delivery]??'';
  el('watch').textContent=watching?tr('Stop watching','停止监看'):tr('Watch locally','本地监看');
  el('watch').disabled=locked&&!watching;
  el('delivery-result').textContent=tr('Last result','查看上次结果');
  el('delivery-result').disabled=locked||!clickKey||!v.threads;
  if(!clickKey)el('delivery-help').textContent+=tr(' Direct panel access required to change.',' 更改模式需要本机面板直连设置。');
}
function renderFlow(v,locked){
  const f=v.flow;
  el('auto-title').textContent=tr('Automatic collaboration','自动协作')+(f?' · '+(f.paused?tr('Paused','已暂停'):tr('Enabled','已开启')):'');
  el('auto-explain').textContent=tr('Sends a short result to this conversation after each Codex stage. Uses planner quota. No new permissions.','每个 Codex 阶段结束后向本会话发送摘要，唤醒规划模型并消耗其额度。不会授予新权限。');
  for(const [k,label] of Object.entries({wake:tr('Wake limit','唤醒上限'),stage:tr('Stage limit','阶段上限'),retry:tr('Failure retries','失败重试上限'),
    char:tr('Report chars','摘要字符数'),checkpoint:tr('Group work by decision','合并执行步骤，仅在决策点返回')}))el(k+'-label').textContent=label;
  for(const k of ['wakes','stages','retries','chars','checkpoints']){
    const input=el('auto-'+k);input.disabled=!!f||locked;
    if(f){if(k==='checkpoints')input.checked=f[k];else input.value=String(f[k])}
  }
  const enable=el('delivery-auto'),pause=el('auto-pause');
  enable.disabled=locked||!clickKey||!!f||!v.online;
  enable.textContent=f?tr('Automatic','自动协作'):v.online?tr('Enable & allow wake-ups','开启并允许唤醒'):tr('Relay offline · refresh','接续服务离线，请刷新');
  pause.hidden=!f;pause.disabled=locked||!f||!clickKey||f.stale;
  pause.textContent=f?.paused?tr('Resume','恢复接续'):tr('Pause','暂停接续');
  const line=el('flow-state');
  if(!f){line.textContent='';return}
  const status={running:tr('Running','执行中'),queued:tr('Queued','等待唤醒'),sending:tr('Sending','正在通知'),sent:tr('Sent','已通知'),
    uncertain:tr('Unknown · check manually','送达未确认，请人工核对'),expired:tr('Expired','通知过期'),unavailable:tr('Unavailable','需人工接续'),
    interrupted:tr('Interrupted','已中断'),inline:tr('Inline','直接返回')};
  line.textContent=[tr('Wake attempts ','唤醒尝试 ')+f.used+'/'+f.wakes+' · '+tr('Stages ','阶段 ')+f.history.length+'/'+f.stages,
    ...f.history.slice(-5).map((h,i)=>'#'+(Math.max(0,f.history.length-5)+i+1)+' '+new Date(h.started).toLocaleTimeString()+' · '+(status[h.notice]??'—')+(h.status==='failed'?tr(' · failed',' · 执行失败'):'')),
    !v.online?tr('Relay offline','后台接续离线'):'',
    f.paused?tr('Paused. Active work continues.','接续已暂停，运行中的任务不会停止。'):'',
    f.stale||f.blocked||['interrupted','unavailable','expired','uncertain'].includes(f.history.at(-1)?.notice)?
      tr('Review before re-arming. Switch to Economy to close this plan.','请核对结果。切回节省额度可结束本计划，重新开启时重置预算。'):''].filter(Boolean).join('\n');
}
function stopWatching(){
  watchEpoch++;watching=false;
  if(watchTimer!==null)clearTimeout(watchTimer);
  watchTimer=null;el('watch-info').textContent='';
}
el('watch').addEventListener('click',()=>{
  if(watching){stopWatching();renderUsage();return}
  const conversationId=currentItem()?.conversationId,view=usageView,epoch=++watchEpoch;
  if(!view||!conversationId||!usageResult?.hybrid)return;
  watching=true;renderUsage();
  const current=()=>watching&&epoch===watchEpoch&&view===usageView&&currentItem()?.conversationId===conversationId;
  let running=['starting','running'].includes(usageResult.status);
  const tick=async()=>{
    if(!current())return;
    try{
      const r=await app.callServerTool({name:'panel_usage',arguments:{view,conversationId,scope:'activity'}},{timeout:10000});
      if(!current())return;
      const m=r?._meta?.snapshot;
      if(r?.isError||typeof m?.active!=='boolean')throw Error();
      if(m.flow&&usageResult.flow?.key===m.flow.key){
        usageResult.flow=m.flow;usageResult.online=m.online;renderUsage();
      }
      const relaying=['queued','sending'].includes(m.flow?.history.at(-1)?.notice);
      if(m.uncertain||(!m.active&&!relaying&&(running||m.threads!==usageResult.threads||m.dispatchAt>usageResult.dispatchAt))){
        const s=await app.callServerTool({name:'panel_usage',arguments:{view,conversationId,scope:'session'}},{timeout:25000});
        if(!current())return;
        if(!s?._meta?.snapshot?.gemini)throw Error();
        usageResult=s._meta.snapshot;stopWatching();renderUsage();void diagnose();return;
      }
      running=m.active||relaying;
      el('watch-info').textContent=(running?tr('Running or waiting for input','执行中或等待确认'):tr('Waiting for dispatch','等待派发'))+
        tr(' · local checks every 12s',' · 每 12 秒检查本机状态');
      watchTimer=setTimeout(tick,12000);
    }catch{
      if(current()){stopWatching();el('watch-info').textContent=tr('Reload conversations.','请重新载入会话。');renderUsage()}
    }
  };
  tick();
});
for(const choice of [...deliveryModes,'result','auto','pause'])el(choice==='pause'?'auto-pause':'delivery-'+choice).addEventListener('click',async()=>{
  const conversationId=currentItem()?.conversationId,view=usageView,serial=usageSerial,v=usageResult;
  if(!clickKey||!conversationId||!v?.hybrid||deliveryBusy)return;
  const action=choice==='pause'&&v.flow?.paused?'resume':choice;
  const settings=action==='auto'?{...Object.fromEntries(['wakes','stages','retries','chars'].map(k=>[k,Number(el('auto-'+k).value)])),checkpoints:el('auto-checkpoints').checked}:undefined;
  deliveryBusy=true;renderUsage();
  const note=el('delivery-note');note.textContent=tr('Reading…','处理中…');
  try{
    const r=await app.callServerTool({name:'panel_delivery',arguments:{view,conversationId,clickKey,revision:v.revision,previous:v.delivery,action,settings,flowKey:v.flow?.key}},{timeout:25000});
    if(serial!==usageSerial||conversationId!==currentItem()?.conversationId)return;
    if(r?.isError||!r?._meta)throw Error();
    if(action==='result'){
      const report=r._meta.report;
      note.textContent=new Date(report.at).toLocaleString()+'\n'+report.text+(report.truncated?'…':'');
    }else{
      usageResult.delivery=r._meta.delivery;usageResult.flow=r._meta.flow;
      note.textContent=tr('Saved for the next assignment.','已保存，下次派发时使用。');
    }
  }catch{if(serial===usageSerial)note.textContent=action==='auto'?tr('Check profile, limits and idle status. Governance must be off.','请检查模型、预算和空闲状态。任务治理开启时不可自动接续。'):tr('No result or stale view. Refresh.','暂无可读结果或视图已过期，请刷新。')}
  finally{if(serial===usageSerial){deliveryBusy=false;renderUsage()}}
});
el('usage-refresh').addEventListener('click',refreshUsage);
el('usage-period').addEventListener('change',renderUsage);
function render() {
  const s = chosen();
  const past=selectedHistory();
  showState(s??past);
  renderUsage();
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
  usageView=null;resetUsage();previousUsage.clear();priorLimits.clear();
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
  const prior=chosen()?.conversationId;
  historyItems=[];
  const data = await request('panel_list', {includeModels:true});
  if (!validSessions(data)) throw Error('Unexpected response');
  sessions = data.conversations.map(s=>({...s,title:displayTitle(data,s.conversationId)})); showCatalog(validCatalog(data.models)?data.models:[]); fill();
  restoreUsage(data,prior);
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
  const prior=selectedHistory()?.conversationId;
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
  restoreUsage(data,prior);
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
select.addEventListener('change', () => { clearTasks(); fillThreads(); fillModels();refreshUsage();say(selectedHistory()||chosen()?'Check the selected conversation and profile.':'Choose the exact conversation. Nothing has been changed.'); });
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
