// Run the exact extracted bundle's installer and installed configured MCP entrypoints.
// No real desktop, user state, confirmation windows, Codex credentials or model calls.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
const [arg,baselineArg]=process.argv.slice(2);
if(!arg)throw Error('Usage: node scripts/test-installed-preview.mjs EXTRACTED_BUNDLE');
const bundle=path.resolve(arg),source=path.join(bundle,'plugin');
const {managePreview}=await import(pathToFileURL(path.join(bundle,'install-preview.mjs')));
const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'agy installed preview ')));
const home=path.join(base,'home'),stateHome=path.join(base,'state'),taskHome=path.join(base,'tasks');
const workspace=path.join(base,'disposable-workspace');
for(const p of [home,stateHome,taskHome,workspace])fs.mkdirSync(p);
const sentinel=path.join(taskHome,'sentinel'),sessionSentinel=path.join(stateHome,'sentinel');fs.writeFileSync(sentinel,'preserve');fs.writeFileSync(sessionSentinel,'preserve-session');
const run=(action,args={})=>managePreview({action,home,stateHome,taskHome,hostStopped:true,...args});
const env={HOME:home,USERPROFILE:home,AGY_RESEARCH_SESSION_HOME:stateHome,AGY_RESEARCH_HOME:taskHome,
  CODEX_HOME:path.join(base,'unused-codex-home'),CODEX_BIN:path.join(base,'must-not-exist.exe'),
  PATH:process.env.PATH??'',TEMP:base,TMP:base,TMPDIR:base};
for(const k of ['SystemRoot','WINDIR','SystemDrive','PATHEXT','COMSPEC'])if(process.env[k])env[k]=process.env[k];
async function verify(active){
  const require=createRequire(path.join(active,'package.json'));
  const {Client}=require('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=require('@modelcontextprotocol/sdk/client/stdio.js');
  const config=JSON.parse(fs.readFileSync(path.join(active,'mcp_config.json'),'utf8')).mcpServers;
  assert.deepEqual(Object.keys(config).sort(),['bridge','panel']);
  const hooks=JSON.parse(fs.readFileSync(path.join(active,'hooks.json'),'utf8'))['research-session'];
  const conversationId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const hook=(handler,event)=>{
    const args=handler.command.split(' ');assert.equal(args.shift(),'node');
    const child=spawnSync(process.execPath,args,{cwd:active,env,input:JSON.stringify(event),encoding:'utf8',timeout:10000});
    assert.equal(child.status,0,child.stderr);return JSON.parse(child.stdout);
  };
  hook(hooks.PreInvocation[0],{hookEventName:'PreInvocation',conversationId,cwd:workspace});
  const blocked=hook(hooks.PreToolUse[0].hooks[0],{hookEventName:'PreToolUse',conversationId,cwd:workspace,
    toolCall:{id:'native-install-fixture',name:'mcp_codex_bridge_codex_run',args:{cwd:workspace,prompt:'must not dispatch'}}});
  assert.equal(blocked.decision,'deny');
  for(const name of ['bridge','panel']){
    const spec=config[name];assert.equal(spec.command,'node');
    const client=new Client({name:'installed-preview-fixture',version:'1.0.0'});
    const transport=new StdioClientTransport({command:process.execPath,
      args:spec.args.map(x=>x.replace('${PLUGIN_ROOT}',active)),cwd:active,env:{...env,...spec.env},stderr:'pipe'});
    try{
      await client.connect(transport);
      const tools=(await client.listTools()).tools.map(t=>t.name);
      if(name==='bridge'){
        assert.ok(tools.includes('codex_run')&&!tools.includes('codex_worktree')&&!tools.includes('codex_review'));
        await assert.rejects(client.callTool({name:'codex_run',arguments:{cwd:workspace,prompt:'must not dispatch'}}),
          e=>e.code===-32000&&/Codex session authorization unavailable/.test(e.message));
      }else{
        assert.ok(tools.includes('panel_open')&&tools.includes('panel_set_mode')&&tools.includes('panel_set_governance'));
        const resource=(await client.readResource({uri:'ui://agy-research/control.html'})).contents[0];
        assert.match(resource.text,/Gemini \/ Codex/);assert.ok(!resource.text.includes('<!--PANEL_SCRIPT-->'));
        const result=await client.callTool({name:'panel_open',arguments:{}});
        assert.ok(!result.isError);
      }
    }finally{await client.close()}
  }
}
try{
  if(baselineArg){
    const legacy=path.resolve(baselineArg);
    const {managePreview:oldInstaller}=await import(pathToFileURL(path.join(legacy,'install-preview.mjs')));
    const original=oldInstaller({action:'install',home,stateHome,taskHome,hostStopped:true,source:path.join(legacy,'plugin')});
    assert.equal(original.version,'0.3.0-preview.1');
    await verify(original.active);
    const first=run('update',{source});assert.equal(first.version,'0.3.0-preview.10');assert.ok(first.backupId);
    await verify(first.active);
    const rolled=run('rollback',{backupId:first.backupId});assert.equal(rolled.version,'0.3.0-preview.1');
    await verify(rolled.active);
    assert.equal(fs.readFileSync(sentinel,'utf8'),'preserve');assert.equal(fs.readFileSync(sessionSentinel,'utf8'),'preserve-session');
    console.log('Byte-verified delivered preview.1 installed, updated to preview.10 and rolled back with state preserved.');
  }
  const installed=run(baselineArg?'update':'install',{source});assert.equal(installed.version,'0.3.0-preview.10');
  await verify(installed.active);
  const updated=run('update',{source});assert.ok(updated.backupId);
  const restored=run('rollback',{backupId:updated.backupId});assert.equal(restored.version,installed.version);
  await verify(restored.active);
  const removed=run('uninstall');assert.ok(removed.backupId);assert.equal(fs.existsSync(restored.active),false);
  const revived=run('rollback',{backupId:removed.backupId});assert.equal(revived.version,installed.version);
  assert.equal(fs.readFileSync(sentinel,'utf8'),'preserve');assert.equal(fs.readFileSync(sessionSentinel,'utf8'),'preserve-session');
  assert.equal(fs.existsSync(env.CODEX_HOME),false);
  console.log('Extracted candidate installed, both configured MCP entrypoints initialized, native dispatch denied, update/rollback/uninstall passed; no desktop or inference.');
}finally{fs.rmSync(base,{recursive:true,force:true})}
