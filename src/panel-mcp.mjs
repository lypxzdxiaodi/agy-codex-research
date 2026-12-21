// Separate control-plane server: no Codex execution or model-supplied consent.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { ControlPanel } from './control-panel.mjs';
import { TaskSessionLinks } from './task-session-links.mjs';
import { Store } from './store.mjs';
import { PanelInteraction, requestIdPattern } from './panel-interaction.mjs';
import { randomUUID } from 'node:crypto';
import { clickDecision } from './panel-clicks.mjs';
import { conversationTitle } from './gemini-history.mjs';
import { deliveryOf, deliveries, changeDelivery } from './delivery.mjs';
import { flowView,pauseFlow } from './auto-flow.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { latestReport } from './session-usage.mjs';
import { RestartPanel } from './restart-state.mjs';

export const PANEL_URI = 'ui://agy-research/control.html';
const empty = z.strictObject({});
const text = message => ({ content: [{ type: 'text', text: message }] });
export function createPanelServer({ policy, reservations, presenter, html, catalogReader, statusReader, store = new Store(), directClicks=false, usageReader, limits }) {
  if (typeof html !== 'string' || !html.length || Buffer.byteLength(html) > 10 * 1024 * 1024) throw Error('Build the offline control panel first.');
  const interactions = new PanelInteraction();
  const key=directClicks===true?randomUUID():null;
  if(key)html=html.replace('<body>','<body><input type="hidden" id="click-key" value="'+key+'">');
  const clicks=new WeakSet();
  const present = (prompt, signal) => {
    const decision=clicks.has(signal)&&clickDecision(prompt.kind);
    return decision?{decision}:presenter(prompt, signal, stage => interactions.progress(signal,stage));
  };
  const panel = new ControlPanel(policy, reservations, present, catalogReader, statusReader);
  const governance = new TaskSessionLinks(policy, reservations, store, present);
  const server = new McpServer({ name: 'agy-research-control', version: '0.2.0' });
  registerAppResource(server, 'Collaboration controls', PANEL_URI, {
    mimeType: RESOURCE_MIME_TYPE,
    _meta: { ui: { csp: {} } }
  }, async () => ({ contents: [{ uri: PANEL_URI, mimeType: RESOURCE_MIME_TYPE, text: html, _meta: { ui: { csp: {} } } }] }));
  registerAppTool(server, 'panel_open', {
    title: 'Gemini / Codex collaboration',
    description: 'Open the control panel. Does not disclose sessions, change settings or start work.',
    inputSchema: empty,
    _meta: { ui: { resourceUri: PANEL_URI }, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Gemini / Codex' },{type:'global',title:'Codex Research'}] } }
  }, async () => text('Open the collaboration side panel in Antigravity App. Select an observed conversation explicitly.'));
  // Opaque per-request identifier, no conversation identity or consent.
  const idSchema = z.string().regex(requestIdPattern);
  // A short-lived view grant is issued after a confirmed list request only.
  // It never authorizes model work, a mode change or an arbitrary thread.
  const views=new Map();
  const restart=new RestartPanel(policy,reservations,statusReader);
  registerAppTool(server,'panel_recovery',{
    description:'Inspect a listed workspace. Only an explicit panel confirmation can settle a verified terminal turn.',
    inputSchema:z.strictObject({view:z.string().uuid(),conversationId:z.string().uuid(),
      ticket:z.string().uuid().optional(),clickKey:z.string().uuid().optional(),writersStopped:z.literal(true).optional()}),
    _meta:{ui:{resourceUri:PANEL_URI,visibility:['app']}}
  },async(args,extra)=>{
    const {view,conversationId,ticket,clickKey,writersStopped}=args,grant=views.get(view);
    const valid=()=>!!grant&&views.get(view)===grant&&grant.until>Date.now()&&grant.ids.has(conversationId);
    try{
      if(ticket?(!key||key!==clickKey||!writersStopped):(clickKey||writersStopped))throw Error();
      const recovery=await restart.check(args,valid,extra.signal);
      return {...text('Workspace checked.'),_meta:{recovery}};
    }catch{return {...text('Refresh workspace status.'),isError:true}}
  });
  const online=()=>{
    try{const age=Date.now()-Number(fs.readFileSync(path.join(policy.base,'relay-heartbeat'),'utf8'));return age>=0&&age<60000}
    catch{return false}
  };
  registerAppTool(server,'panel_usage',{
    description:'Read numeric token and account quota snapshots for one listed conversation only.',
    inputSchema:z.strictObject({view:z.string().uuid(),conversationId:z.string().uuid(),scope:z.enum(['session','limits','activity'])}),
    _meta:{ui:{resourceUri:PANEL_URI,visibility:['app']}}
  },async({view,conversationId,scope})=>{
    const grant=views.get(view);
    try{
      if(grant&&grant.until>Date.now()&&grant.ids.has(conversationId)){
        let snapshot;
        const dispatchAt=()=>policy.read(conversationId).lastDispatchAt??0;
        if(scope==='activity'){
          const ledger=reservations.read();
          const active=ledger.active.find(a=>a.conversationId===conversationId);
          snapshot={active:!!active,uncertain:!!active?.uncertain,dispatchAt:dispatchAt(),threads:ledger.owners.filter(o=>o.conversationId===conversationId).length,
            flow:flowView(ledger,policy.read(conversationId)),online:online()};
        }else if(scope==='session'){
          const s=policy.read(conversationId);
          snapshot={...await usageReader(conversationId),dispatchAt:dispatchAt(),delivery:deliveryOf(s),revision:s.revision,hybrid:s.mode==='hybrid',
            flow:flowView(reservations.read(),s),online:online()};
        }else snapshot=await limits();
        if(grant.until>Date.now()&&views.get(view)===grant)
          return {...text('Usage updated.'),_meta:{snapshot}};
      }
    }catch{/* missing data is not zero consumption */}
    return {...text('Usage unavailable. Refresh the conversation list.'),isError:true};
  });
  registerAppTool(server,'panel_delivery',{
    description:'Change response preferences or explicitly view the latest local result for a listed collaboration.',
    inputSchema:z.strictObject({view:z.string().uuid(),conversationId:z.string().uuid(),clickKey:z.string().uuid(),
      revision:z.number().int().nonnegative(),previous:z.enum(deliveries),action:z.enum(['result','pause','resume',...deliveries]),
      flowKey:z.string().uuid().optional(),settings:z.strictObject({wakes:z.number().int(),stages:z.number().int(),
        retries:z.number().int(),chars:z.number().int(),checkpoints:z.boolean()}).optional()}),
    _meta:{ui:{resourceUri:PANEL_URI,visibility:['app']}}
  },async({view,conversationId,clickKey,revision,previous,action,settings,flowKey})=>{
    const grant=views.get(view);
    try{
      if(!key||key!==clickKey||!grant||grant.until<=Date.now()||!grant.ids.has(conversationId))throw Error();
      const s=policy.read(conversationId);
      if(!s.observed||s.mode!=='hybrid'||s.revision!==revision||deliveryOf(s)!==previous)throw Error();
      if(action==='result'){
        const report=latestReport(reservations,conversationId,process.env.CODEX_HOME);
        if(grant.until<=Date.now())throw Error();
        return {...text('Local result available in panel.'),_meta:{report}};
      }
      if(action==='auto'&&(!online()||!settings||reservations.read().active.some(r=>r.conversationId===conversationId)))throw Error();
      if(previous==='auto'&&s.automation?.key!==flowKey)throw Error();
      const changed=['pause','resume'].includes(action)?
        pauseFlow(policy,conversationId,revision,flowKey,action==='pause'):
        changeDelivery(policy,conversationId,revision,previous,action,settings);
      return {...text('Delivery preference saved.'),_meta:{delivery:deliveryOf(changed),flow:flowView(reservations.read(),changed)}};
    }catch{return {...text('Unavailable. Refresh the current conversation.'),isError:true}}
  });
  for (const [name,action] of [['panel_request_state', id=>interactions.status(id)],['panel_cancel_request',id=>interactions.cancel(id)]]) {
    registerAppTool(server,name,{description:'Inspect or cancel only the matching control-panel request. Never stops Codex work.',inputSchema:z.strictObject({requestId:idSchema}),
      _meta:{ui:{resourceUri:PANEL_URI,visibility:['app']}}},async ({requestId})=>({...text('Control panel request state.'),structuredContent:action(requestId)}));
  }
  const helper = (name, description, inputSchema, run) => registerAppTool(server, name, {
    description, inputSchema:inputSchema.extend({requestId:idSchema.optional(),clickKey:z.string().uuid().optional()}), _meta: { ui: { resourceUri: PANEL_URI, visibility: ['app'] } }
  }, async (args, extra) => {
    const {requestId,clickKey,...scope}=args;
    const outcome=await interactions.run(requestId,extra.signal,signal=>{
      if(clickKey!==undefined){
        if(!key||clickKey!==key)throw Error('Stale panel');
        clicks.add(signal);
      }
      return run(scope,signal);
    });
    if(outcome.diagnostic)return {...text('Control panel request not completed. Check the diagnostic category and retry safely.'),isError:true,structuredContent:{diagnostic:outcome.diagnostic}};
    // Titles are UI-only. Hosts that strip _meta still get date + exact ID.
    if(name==='panel_history'||name==='panel_list'){
      const result=outcome.result;
      const titles={},openings={};
      for(const {conversationId,key,opening} of result.items??result.conversations){
        const title=conversationTitle(policy.brain,conversationId);
        if(title)titles[conversationId]=title;
        else if(key&&opening)openings[key]=opening;
      }
      const structuredContent=name==='panel_list'?result:
        {items:result.items.map(({opening,...item})=>item),models:result.models};
      const meta={titles,openings};
      if(usageReader&&limits){
        meta.usageView=randomUUID();
        views.set(meta.usageView,{ids:new Set((result.items??result.conversations).map(x=>x.conversationId)),until:Date.now()+1800000});
        while(views.size>8)views.delete(views.keys().next().value);
      }
      return {...text('Select a local conversation in the panel.'),structuredContent,_meta:meta};
    }
    if(name==='panel_prepare'&&scope.action==='preview'){
      const {excerpts,...receipt}=outcome.result;
      return {...text('Review excerpts in the panel.'),structuredContent:receipt,_meta:{excerpts}};
    }
    return {...text('Panel request completed. View the result in the panel.'),structuredContent:outcome.result};
  });
  helper('panel_history','Request local confirmation for existing Gemini sessions and the model catalog.',empty,(a,s)=>panel.history(a,s));
  helper('panel_prepare','Confirm a selected history entry, profile and optional one-time handoff or cancel pending setup.',
    z.strictObject({key:z.string().uuid(),action:z.enum(['enable','handoff','cancel','preview']),model:z.string().optional(),effort:z.string().optional(),previewId:z.string().uuid().optional()}),
    (a,s)=>panel.prepare(a,s,clicks.has(s)));
  helper('panel_list', 'Request local confirmation for observed conversations and optionally the model catalog.', z.strictObject({includeModels:z.literal(true).optional()}), (a,s) => panel.list(a,s));
  helper('panel_models', 'Request local confirmation to read the configured Codex model catalog. Does not start a task.', empty, (a,s) => panel.models(a,s));
  helper('panel_set_mode', 'Request local user confirmation to change the exact selected conversation mode.', z.strictObject({
    conversationId: z.string(), revision: z.number().int().nonnegative(), mode: z.enum(['native','hybrid'])
  }), (a,s) => panel.setMode(a,s));
  helper('panel_set_model', 'Request explicit local user confirmation to save an exact model and effort for future work in the selected conversation. Does not start or change existing work.', z.strictObject({
    conversationId: z.string(), revision: z.number().int().nonnegative(), model: z.string(), effort: z.string()
  }), (a,s) => panel.setModelPreference(a,s));
  helper('panel_thread_status', 'Request explicit local confirmation to inspect advisory stored status for an exact owned thread. Does not resume, stop or release work.', z.strictObject({
    conversationId: z.string(), revision: z.number().int().nonnegative(), threadId: z.string()
  }), (a,s) => panel.threadStatus(a,s));
  helper('panel_set_governance', 'Request local confirmation to change optional governance independently of collaboration mode. No task is approved or started.', z.strictObject({
    conversationId: z.string(), policyRevision: z.number().int().nonnegative(), enabled: z.boolean()
  }), (a,s) => governance.setEnabled(a,s));
  helper('panel_tasks', 'Request local confirmation to read bounded task summaries in the exact observed project. Does not expose raw history or authorize execution.', z.strictObject({
    conversationId: z.string(), policyRevision: z.number().int().nonnegative()
  }), (a,s) => governance.listTasks(a,s));
  helper('panel_plan_task', 'Register a new planned task only after local confirmation of its full scope. Does not approve or start work.', z.strictObject({
    conversationId:z.string(),policyRevision:z.number().int().nonnegative(),sequence:z.number().int().nonnegative(),
    lane:z.string(),mode:z.enum(['write','review']),dependsOn:z.array(z.number().int().positive()).max(200),
    goal:z.string(),scope:z.string(),checks:z.string(),outOfScope:z.string(),allowedOperations:z.string(),stopConditions:z.string()
  }), (a,s) => governance.planTask(a,s));
  const selection={conversationId:z.string(),policyRevision:z.number().int().nonnegative(),taskId:z.number().int().positive(),
    taskRevision:z.number().int().positive(),linkCount:z.number().int().nonnegative()};
  helper('panel_task_detail','Request local confirmation to read one current task brief and selected conversation checkpoint. No raw history or execution authority.',
    z.strictObject(selection),(a,s)=>governance.taskDetail(a,s));
  helper('panel_link_task','Request local confirmation to associate this exact task with the selected conversation and optional owned thread. Supersedes prior approval; does not dispatch.',
    z.strictObject({...selection,threadId:z.string().nullable(),checkpoint:z.string(),evidence:z.string(),remaining:z.string()}),async(a,s)=>{
      const result=await governance.link(a,s);
      return {taskId:result.taskId,linkCount:result.linkCount,link:{conversationId:result.link.conversationId,taskRevision:result.link.taskRevision,threadId:result.link.threadId}};
    });
  helper('panel_approve_task','Request distinct local approval of the exact task scope and association. Does not start work or approve individual commands.',
    z.strictObject(selection),(a,s)=>governance.approve(a,s));
  helper('panel_revise_task','Request local confirmation of exact previous and revised scope. Invalidates old approval; no work starts.',
    z.strictObject({...selection,dependsOn:z.array(z.number().int().positive()).max(200),goal:z.string(),scope:z.string(),checks:z.string(),
      outOfScope:z.string(),allowedOperations:z.string(),stopConditions:z.string(),reason:z.string()}),(a,s)=>governance.reviseTask(a,s));
  helper('panel_accept_task','Request explicit human evaluation and local confirmation of an exact settled runtime result. Terminal completion alone is not acceptance.',
    z.strictObject({...selection,reservationId:z.string(),threadId:z.string(),turnId:z.string(),evaluation:z.string()}),async(a,s)=>{
      const result=await governance.accept(a,s);
      return {taskId:result.taskId,status:result.status,taskRevision:result.acceptance.revision,reservationId:result.acceptance.reservationId};
    });
  helper('panel_cancel_orphan','Request local confirmation to cancel an exact orphan intent only after checking all external writers have stopped. Does not release a real reservation or stop a process.',
    z.strictObject({...selection,reservationId:z.string()}),(a,s)=>governance.reconcileOrphan(a,s));
  helper('panel_archive_task','Request local confirmation to archive the exact settled task with its existing outcome. Does not accept work or archive a host conversation.',
    z.strictObject({...selection,summary:z.string()}),(a,s)=>governance.archiveTask(a,s));
  return server;
}
