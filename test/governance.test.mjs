import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Store,rootFor} from '../src/store.mjs';
import {guardedEntry} from '../scripts/guarded-entry.mjs';
import {guardedAppServer} from '../scripts/guarded-app-server.mjs';
const repo=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
function fixture(t){const base=fs.mkdtempSync(path.join(os.tmpdir(),'research-test-'));t.after(()=>fs.rmSync(base,{recursive:true,force:true}));const cwd=path.join(base,'project');fs.mkdirSync(cwd);const home=path.join(base,'ledger');return {base,cwd,home,s:new Store(home)};}
const brief={goal:'Implement neuron',scope:'src/model.py only',checks:'unit tests'};
test('plan approval, precise args, bind new thread, accept, archive, resume',t=>{const {s,cwd}=fixture(t);s.profile(cwd,'main',{model:'test-model',effort:'high',speedNote:'local'});const a=s.plan(cwd,'main',brief);assert.equal(a.id,1);assert.throws(()=>s.prepare(cwd,a.id),/approved/);s.approve(cwd,a.id);const p=s.prepare(cwd,a.id);assert.equal(p.codex_run.model,'test-model');assert.equal(p.codex_run.effort,'high');assert.equal(p.codex_run.sandbox,'workspace-write');assert.equal(p.codex_run.approval,'on-request');assert.equal(p.codex_run.thread_id,undefined);assert.throws(()=>s.prepare(cwd,a.id));s.record(cwd,1,{status:'running',thread_id:'thread-1'});s.record(cwd,1,{status:'completed',result:'done',evidence:'pytest passed'});s.accept(cwd,1);s.archive(cwd,1,'next');const b=s.plan(cwd,'main',brief);assert.equal(b.id,2);s.approve(cwd,2);assert.equal(s.prepare(cwd,2).codex_run.thread_id,'thread-1');});
test('project exclusion and uncertain recovery',t=>{const {s,cwd}=fixture(t);const a=s.plan(cwd,'main',brief),b=s.plan(cwd,'other',brief);s.approve(cwd,a.id);s.approve(cwd,b.id);s.prepare(cwd,a.id);assert.throws(()=>s.prepare(cwd,b.id),/Another/);s.record(cwd,a.id,{status:'uncertain'});assert.throws(()=>s.prepare(cwd,b.id),/Another/);s.cancel(cwd,a.id,'confirmed process stopped');assert.equal(s.prepare(cwd,b.id).task_id,b.id);});
test('existing thread binding and wrong response rejected',t=>{const {s,cwd}=fixture(t);s.bind(cwd,'main','old');assert.throws(()=>s.bind(cwd,'other','old'));s.plan(cwd,'main',brief);assert.throws(()=>s.profile(cwd,'main',{model:'other'}));s.approve(cwd,1);assert.equal(s.prepare(cwd,1).codex_run.thread_id,'old');assert.throws(()=>s.record(cwd,1,{status:'running',thread_id:'wrong'}));assert.equal(s.status(cwd).tasks[0].status,'dispatching');});
test('fresh review thread never binds writer and bound review rejected',t=>{const {s,cwd}=fixture(t);s.bind(cwd,'main','writer');s.plan(cwd,'main',{...brief,mode:'review'});s.approve(cwd,1);assert.throws(()=>s.prepare(cwd,1),/unbound/);s.cancel(cwd,1,'not dispatched');s.plan(cwd,'review-1',{...brief,mode:'review'});s.approve(cwd,2);assert.equal(s.prepare(cwd,2).codex_run.sandbox,'read-only');s.record(cwd,2,{status:'completed',thread_id:'review-thread',result:'ok',evidence:'diff inspected'});assert.equal(s.status(cwd).lanes['review-1'].thread_id,undefined);});
test('required evidence and input validation',t=>{const {s,cwd}=fixture(t);assert.throws(()=>s.plan(cwd,'__proto__',brief));assert.throws(()=>s.plan(cwd,'toString',brief));assert.throws(()=>s.plan(cwd,'main',{...brief,checks:''}));s.plan(cwd,'main',brief);assert.throws(()=>s.accept(cwd,1));s.approve(cwd,1);s.prepare(cwd,1);assert.throws(()=>s.record(cwd,1,{status:'completed',thread_id:'x',result:'ok'}));assert.equal(s.status(cwd).tasks[0].status,'dispatching');});
test('canonical git root and local ledger persistence',t=>{const {s,cwd,home}=fixture(t);assert.equal(spawnSync('git',['init',cwd]).status,0);const sub=path.join(cwd,'sub');fs.mkdirSync(sub);assert.equal(rootFor(sub),rootFor(cwd));s.plan(sub,'main',brief);assert.equal(new Store(home).status(cwd).tasks[0].id,1);assert.ok(!fs.existsSync(path.join(cwd,'.agy-codex-research')));});
test('lock is fail closed',t=>{const {s,cwd,home}=fixture(t);fs.mkdirSync(home);const lock=s.file(rootFor(cwd))+'.lock';fs.writeFileSync(lock,'');assert.throws(()=>s.plan(cwd,'main',brief),/busy/);assert.ok(fs.existsSync(lock));});
test('MCP stdio handshake, schemas, plan, gate, malformed and unknown methods',t=>{const {cwd,home}=fixture(t);const req=(id,method,params)=>JSON.stringify({jsonrpc:'2.0',id,method,params});const lines=[req(1,'initialize',{protocolVersion:'2025-06-18'}),JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'}),req(2,'tools/list',{}),req(3,'tools/call',{name:'research_plan',arguments:{cwd,lane:'main',...brief}}),req(4,'tools/call',{name:'research_prepare',arguments:{cwd,id:1}}),req(5,'tools/call',{name:'research_plan',arguments:{cwd,lane:'main',...brief,extra:'no'}}),'broken',req(6,'unsupported',{})];const r=spawnSync(process.execPath,[path.join(repo,'src/server.mjs')],{input:lines.join('\n')+'\n',encoding:'utf8',env:{...process.env,AGY_RESEARCH_HOME:home}});assert.equal(r.status,0,r.stderr);const out=r.stdout.trim().split('\n').map(JSON.parse);assert.equal(out.length,7);assert.equal(out[0].result.protocolVersion,'2025-06-18');assert.equal(out[1].result.tools.length,4);assert.equal(JSON.parse(out[2].result.content[0].text).id,1);assert.equal(out[3].result.isError,true);assert.equal(out[4].result.isError,true);assert.equal(out[5].error.code,-32700);assert.equal(out[6].error.code,-32601);});
test('assembly guards the pinned entry, registers hooks, and rejects overwrite',t=>{
 const {base}=fixture(t), source=path.join(repo,'vendor/codex'),dest=path.join(base,'out');
 const run=()=>spawnSync(process.execPath,[path.join(repo,'scripts/assemble.mjs'),source,dest,'--windows'],{encoding:'utf8'});
 const r=run();assert.equal(r.status,0,r.stderr);
 assert.equal(fs.readFileSync(path.join(dest,'LICENSE'),'utf8'),fs.readFileSync(path.join(source,'LICENSE'),'utf8'));
 assert.equal(fs.readFileSync(path.join(dest,'NOTICE'),'utf8'),fs.readFileSync(path.join(source,'NOTICE'),'utf8'));
 assert.equal(fs.readFileSync(path.join(dest,'lib/app-server.mjs'),'utf8'),guardedAppServer(fs.readFileSync(path.join(source,'lib/app-server.mjs'),'utf8')));
 assert.equal(fs.readFileSync(path.join(dest,'UPSTREAM-README.md'),'utf8'),fs.readFileSync(path.join(source,'README.md'),'utf8'));
 for(const p of ['agents/codex.md','skills/codex-delegate','skills/codex-review']){assert.ok(fs.existsSync(path.join(source,p)));assert.ok(!fs.existsSync(path.join(dest,p)));}
 const routing=fs.readFileSync(path.join(dest,'rules/codex-routing.md'),'utf8');
 assert.match(routing,/Native Gemini is the default/);
 assert.match(routing,/Task governance is an independent opt-in feature/);
 assert.doesNotMatch(JSON.stringify(JSON.parse(fs.readFileSync(path.join(dest,'plugin.json'))).suggestedPrompts),/worktree/i);
 const entry=fs.readFileSync(path.join(dest,'server.mjs'),'utf8');
 assert.match(entry,/server\.connect\(guard\.transport\(/);
 assert.doesNotMatch(entry,/server\.connect\(new StdioServerTransport/);
 const syntax=spawnSync(process.execPath,['--check',path.join(dest,'server.mjs')],{encoding:'utf8'});assert.equal(syntax.status,0,syntax.stderr);
 const cfg=JSON.parse(fs.readFileSync(path.join(dest,'mcp_config.json')));
 assert.equal(cfg.mcpServers.bridge.command,'node');
 assert.deepEqual(cfg.mcpServers.bridge.args,['${PLUGIN_ROOT}/server.mjs']);
 assert.equal(cfg.mcpServers.bridge.env.CODEX_APPROVAL,'on-request');
 assert.deepEqual(Object.keys(cfg.mcpServers).sort(),['bridge','panel']);
 for(const p of ['research-governance/server.mjs','research-governance/cli.mjs','skills/research-delegate','rules/research-governance.md'])assert.ok(!fs.existsSync(path.join(dest,p)),p);
 assert.doesNotMatch(routing,/research_prepare|research_record/);
 assert.deepEqual(cfg.mcpServers.panel.args,['${PLUGIN_ROOT}/research-governance/panel-server.mjs']);
 assert.equal(JSON.parse(fs.readFileSync(path.join(dest,'package.json'))).dependencies['@modelcontextprotocol/ext-apps'],'1.7.5');
 assert.equal(JSON.parse(fs.readFileSync(path.join(dest,'package.json'))).overrides['cross-spawn'],'^7.1.1');
 const evidence=JSON.parse(fs.readFileSync(path.join(dest,'RESEARCH-DEPENDENCIES.json'),'utf8'));
 assert.equal(evidence.sha256,'9daec7f62b4ce3bd2ae48a652d57aa83fb0c3293d4d74720f482b88b184eb0b8');
 assert.deepEqual(fs.readFileSync(path.join(dest,'package-lock.json')),fs.readFileSync(path.join(repo,'overlay/package-lock.json')));
 assert.notDeepEqual(fs.readFileSync(path.join(dest,'package-lock.json')),fs.readFileSync(path.join(source,'package-lock.json')));
 assert.equal(JSON.parse(fs.readFileSync(path.join(dest,'RESEARCH-BUILD.json'),'utf8')).derivedLockSha256,evidence.sha256);
 const hooks=JSON.parse(fs.readFileSync(path.join(dest,'hooks.json')))['research-session'];
 assert.equal(hooks.PreToolUse[0].hooks[0].command,'node ./research-governance/session-hook.mjs');
 assert.equal(hooks.PreInvocation[0].command,hooks.PreToolUse[0].hooks[0].command);
 const home=path.join(base,'session'),env={...process.env,AGY_RESEARCH_SESSION_HOME:home};
 const hook=e=>{const x=spawnSync(process.execPath,[path.join(dest,'research-governance/session-hook.mjs')],{cwd:dest,input:JSON.stringify(e),encoding:'utf8',env});assert.equal(x.status,0,x.stderr);return JSON.parse(x.stdout);};
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 hook({hookEventName:'PreInvocation',conversationId:id,cwd:base});
 const call={hookEventName:'PreToolUse',conversationId:id,toolCall:{id:'fixture',name:'mcp_codex_bridge_codex_run',args:{cwd:base,prompt:'fixture'}}};
 assert.equal(hook(call).decision,'deny');
 assert.deepEqual(hook({...call,toolCall:{name:'read_file'}}),{decision:'allow'});
 assert.notEqual(run().status,0);
});

test('guarded entry accepts LF and CRLF without weakening reviewed source anchors',()=>{
 const source=fs.readFileSync(path.join(repo,'vendor/codex/server.mjs'),'utf8').replaceAll('\r\n','\n');
 const lf=guardedEntry(source),crlf=guardedEntry(source.replaceAll('\n','\r\n'));
 assert.equal(crlf,lf);
 assert.match(lf,/Optional conversation-scoped Codex execution/);
 assert.doesNotMatch(lf,/Bridge to OpenAI Codex via codex app-server\./);
 assert.throws(()=>guardedEntry(source.replace('Bridge to OpenAI Codex via codex app-server.','Changed instructions.')),/Pinned server instructions changed/);
 assert.throws(()=>guardedEntry(source.replace('server.registerTool(','server.registerOther(')),/Pinned tool inventory changed/);
});


test('v1 projection preserves exact history and bindings without granting v2 authority; first write backs up exact bytes',t=>{
 const {s,cwd,home}=fixture(t);
 fs.mkdirSync(home);
 const root=rootFor(cwd),file=s.file(root);
 const v1={version:1,root,sequence:2,lanes:{main:{thread_id:'old-thread'}},tasks:[
  {id:1,lane:'main',mode:'write',...brief,status:'archived',created:'old',events:[{status:'accepted'},{status:'archived'}],thread_id:'old-thread',evidence:'old evidence',result:'old result'},
  {id:2,lane:'main',mode:'write',...brief,status:'approved',created:'old',events:[{status:'approved'}]}
 ]};
 const bytes=JSON.stringify(v1)+'\n';fs.writeFileSync(file,bytes);
 const projected=s.status(cwd);assert.equal(projected.version,2);
 assert.equal(projected.tasks[0].governance.archivedFrom,'accepted');
 assert.equal(projected.tasks[0].governance.acceptance,null);
 assert.equal(projected.tasks[1].governance.approval,null);
 for(const [i,task] of projected.tasks.entries()){const {governance,...old}=task;assert.deepEqual(old,v1.tasks[i]);}
 assert.deepEqual(projected.lanes,v1.lanes);
 assert.equal(fs.readFileSync(file,'utf8'),bytes);
 assert.throws(()=>s.prepare(cwd,2),/approved/);
 assert.equal(fs.readFileSync(file,'utf8'),bytes);
 const later=s.plan(cwd,'later',{...brief,dependsOn:[1]});
 assert.equal(later.id,3);assert.equal(fs.readFileSync(file+'.v1.bak','utf8'),bytes);
 assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).version,2);
 s.approve(cwd,later.id);assert.throws(()=>s.prepare(cwd,later.id),/dependencies/);
 s.approve(cwd,2);assert.equal(s.prepare(cwd,2).codex_run.thread_id,'old-thread');
 assert.equal(fs.readFileSync(file+'.v1.bak','utf8'),bytes);
});
test('dependencies need accepted current revision, including accepted archive but not cancelled archive',t=>{
 const {s,cwd}=fixture(t);
 const a=s.plan(cwd,'first',brief);
 const b=s.plan(cwd,'second',{...brief,dependsOn:[a.id]});
 assert.throws(()=>s.plan(cwd,'missing',{...brief,dependsOn:[999]}),/dependencies/);
 assert.throws(()=>s.plan(cwd,'duplicate',{...brief,dependsOn:[a.id,a.id]}),/dependencies/);
 assert.throws(()=>s.plan(cwd,'self',{...brief,dependsOn:[3]}),/dependencies/);
 s.approve(cwd,b.id);assert.throws(()=>s.prepare(cwd,b.id),/dependencies/);
 s.approve(cwd,a.id);s.prepare(cwd,a.id);
 s.record(cwd,a.id,{status:'completed',thread_id:'first-thread',result:'done',evidence:'test passed'});
 assert.throws(()=>s.prepare(cwd,b.id),/dependencies/);
 s.accept(cwd,a.id);s.archive(cwd,a.id,'accepted handoff');
 assert.equal(s.prepare(cwd,b.id).task_id,b.id);
 s.cancel(cwd,b.id,'confirmed stopped');s.archive(cwd,b.id,'cancelled');
 const c=s.plan(cwd,'third',{...brief,dependsOn:[b.id]});s.approve(cwd,c.id);
 assert.throws(()=>s.prepare(cwd,c.id),/dependencies/);
 const file=s.file(rootFor(cwd)),state=JSON.parse(fs.readFileSync(file,'utf8'));
 state.tasks[0].governance.dependsOn=[c.id];
 fs.writeFileSync(file,JSON.stringify(state));
 assert.throws(()=>s.status(cwd),/dependencies/);
});

const fullScope={...brief,outOfScope:'other files',allowedOperations:'edit model; run unit tests',stopConditions:'stop on failed tests'};
test('scope revision atomically invalidates approval, preserves ID and old reviewed scope, requires explicit fresh revision',t=>{
 const {s,cwd,home}=fixture(t);
 const task=s.plan(cwd,'main',fullScope);
 assert.deepEqual(task.governance.intake,{outOfScope:fullScope.outOfScope,allowedOperations:fullScope.allowedOperations,stopConditions:fullScope.stopConditions});
 s.approve(cwd,task.id,1);
 const revised=s.revise(cwd,task.id,1,{...fullScope,scope:'src/model2.py only',reason:'new requirement'});
 assert.equal(revised.id,task.id);assert.equal(revised.status,'planned');assert.equal(revised.governance.revision,2);
 assert.equal(revised.governance.approval,null);
 assert.equal(revised.governance.revisions[0].scope,brief.scope);
 assert.equal(revised.governance.revisions[0].approval.revision,1);
 assert.deepEqual(new Store(home).status(cwd).tasks[0],revised);
 assert.throws(()=>s.prepare(cwd,task.id),/approved/);
 assert.throws(()=>s.approve(cwd,task.id,1),/revision/);
 assert.throws(()=>s.approve(cwd,task.id),/revision/);
 assert.throws(()=>s.revise(cwd,task.id,1,{...fullScope,reason:'stale'}),/revision/);
 s.approve(cwd,task.id,2);
 const args=s.prepare(cwd,task.id).codex_run;
 assert.match(args.prompt,/src\/model2.py only/);assert.match(args.prompt,/Stop conditions: stop on failed tests/);
 assert.throws(()=>s.revise(cwd,task.id,2,{...fullScope,reason:'while running'}),/after dispatch/);
 s.record(cwd,task.id,{status:'completed',thread_id:'thread',result:'done',evidence:'checks passed'});
 assert.throws(()=>s.accept(cwd,task.id,1),/revision/);
 assert.throws(()=>s.accept(cwd,task.id),/revision/);
 assert.equal(s.accept(cwd,task.id,2).governance.acceptance.revision,2);
 assert.throws(()=>s.revise(cwd,task.id,2,{...fullScope,reason:'after acceptance'}),/after dispatch/);
});
test('incomplete intake, cyclic revision and stale competing revision leave the ledger unchanged',t=>{
 const {s,cwd}=fixture(t);
 assert.throws(()=>s.plan(cwd,'main',{...brief,outOfScope:'other'}),/Complete/);
 const a=s.plan(cwd,'main',brief),b=s.plan(cwd,'other',{...brief,dependsOn:[a.id]});
 s.approve(cwd,a.id,1);
 const before=s.status(cwd);
 assert.throws(()=>s.revise(cwd,a.id,1,{...fullScope,reason:'cycle',dependsOn:[b.id]}),/dependencies/);
 assert.throws(()=>s.revise(cwd,a.id,1,{...brief,reason:'incomplete'}),/Complete/);
 assert.deepEqual(s.status(cwd),before);
 s.revise(cwd,a.id,1,{...fullScope,reason:'changed'});
 assert.throws(()=>s.revise(cwd,a.id,1,{...fullScope,reason:'stale'}),/revision/);
 assert.equal(s.status(cwd).tasks[0].governance.revisions.length,1);
});
