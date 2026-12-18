import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {managePreview} from '../scripts/install-preview.mjs';

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'agy install '));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const home=path.join(root,'home');fs.mkdirSync(home);
  const stateHome=path.join(home,'.agy-codex-research','sessions-v1');fs.mkdirSync(stateHome,{recursive:true});
  fs.writeFileSync(path.join(stateHome,'sentinel'),'unchanged');
  function source(n){
    const version='0.3.0-preview.'+n,src=path.join(root,'candidate '+n);
    const write=(f,data)=>{const p=path.join(src,f);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,data)};
    const lock='{"lockfileVersion":3}';
    write('package-lock.json',lock);
    write('plugin.json',JSON.stringify({name:'codex',version}));
    write('RESEARCH-BUILD.json',JSON.stringify({extension:version,guardedBridge:true,
      upstreamCommit:'ebdbfadab300f50eb6b9e0535767bfc57dbcafab',
      derivedLockSha256:createHash('sha256').update(lock).digest('hex')}));
    write('mcp_config.json',JSON.stringify({mcpServers:{bridge:{command:'node',env:{CODEX_APPROVAL:'on-request'}},panel:{command:'node'}}}));
    for(const f of ['LICENSE','NOTICE','RESEARCH-LICENSE','server.mjs','hooks.json',
      'research-governance/panel-server.mjs','research-governance/panel.html',
      'node_modules/@modelcontextprotocol/sdk/package.json','node_modules/@modelcontextprotocol/ext-apps/package.json',
      'node_modules/zod/package.json','node_modules/.bin/some-shim'])write(f,'fixture '+n);
    return src;
  }
  const run=(action,extra={})=>managePreview({action,home,stateHome,hostStopped:true,...extra});
  const active=path.join(home,'.gemini','config','plugins','codex'),backups=path.join(home,'.gemini','config','agy-codex-research-backups');
  return {home,stateHome,run,active,backups,source};
}
function runtime(home){
  const bin=path.join(home,'CLI with spaces','codex.exe'),dir=path.join(home,'personal CLI home');
  fs.mkdirSync(path.dirname(bin));fs.writeFileSync(bin,'fixture');fs.mkdirSync(dir);
  return {bin,home:dir};
}
const servers=dir=>JSON.parse(fs.readFileSync(path.join(dir,'mcp_config.json'))).mcpServers;
test('opt-in binding survives update without shell environment and rollback restores the original bytes',t=>{
  const {home,source,active,run}=fixture(t),a=source(1),b=source(2),isolatedCodex=runtime(home);
  run('install',{source:a});
  const original=servers(active);
  const change=run('update',{source:a,isolatedCodex:{...isolatedCodex,token:'do-not-copy'}});
  assert.deepEqual(servers(a),original);
  const expected={CODEX_BIN:fs.realpathSync.native(isolatedCodex.bin),CODEX_HOME:fs.realpathSync.native(isolatedCodex.home),
    CODEX_SQLITE_HOME:fs.realpathSync.native(isolatedCodex.home)};
  function verifyBinding(){
    const current=servers(active);
    assert.deepEqual(current.panel.env,expected);
    assert.deepEqual(current.bridge.env,{...expected,CODEX_APPROVAL:'on-request'});
  }
  verifyBinding();
  run('update',{source:b});
  verifyBinding();
  run('rollback',{backupId:change.backupId});
  assert.deepEqual(servers(active),original);
});
test('invalid isolated paths never displace the active plugin or copy credentials',t=>{
  const {home,source,active,run}=fixture(t),a=source(1),b=source(2),binding=runtime(home);
  run('install',{source:a,isolatedCodex:binding});
  const original=servers(active),shared=path.join(home,'.codex');
  fs.mkdirSync(shared);fs.writeFileSync(binding.bin+'.cmd','fixture');
  for(const override of [{bin:'codex.exe'},{bin:binding.bin+'.cmd'},{home:shared},{home:active},{home:b},{home:'relative'}]){
    assert.throws(()=>run('update',{source:b,isolatedCodex:{...binding,...override}}),/absolute|codex.exe|overlap/,
      'Expected rejected binding: '+JSON.stringify(override));
  }
  fs.unlinkSync(binding.bin);
  assert.throws(()=>run('update',{source:b}),/codex.exe/);
  assert.deepEqual(servers(active),original);
  assert.equal(run('uninstall').active,null);
});
test('install, update, rollback and uninstall preserve the exact prior package and separate runtime state',t=>{
  const {run,source,active,backups,stateHome}=fixture(t);
  const a=source(1),b=source(2);
  assert.equal(run('install',{source:a}).version,'0.3.0-preview.1');
  assert.equal(fs.existsSync(path.join(active,'node_modules','.bin')),false);
  assert.equal(fs.readFileSync(path.join(active,'server.mjs'),'utf8'),'fixture 1');
  const update=run('update',{source:b});
  assert.equal(update.version,'0.3.0-preview.2');
  assert.equal(fs.readFileSync(path.join(backups,update.backupId,'server.mjs'),'utf8'),'fixture 1');
  const rollback=run('rollback',{backupId:update.backupId});
  assert.equal(rollback.version,'0.3.0-preview.1');
  assert.equal(fs.readFileSync(path.join(backups,rollback.backupId,'server.mjs'),'utf8'),'fixture 2');
  const removed=run('uninstall');assert.equal(removed.active,null);assert.equal(fs.existsSync(active),false);
  assert.equal(run('rollback',{backupId:removed.backupId}).version,'0.3.0-preview.1');
  assert.equal(fs.readFileSync(path.join(stateHome,'sentinel'),'utf8'),'unchanged');
  assert.equal(fs.readFileSync(path.join(b,'server.mjs'),'utf8'),'fixture 2');
});
test('rejects existing upstream plugin and refuses operations without operator quiescence',t=>{
  const {run,source,active}=fixture(t);const a=source(1);
  assert.throws(()=>run('install',{source:a,hostStopped:false}),/host-stopped/);
  fs.mkdirSync(active,{recursive:true});fs.writeFileSync(path.join(active,'original'),'keep');
  assert.throws(()=>run('install',{source:a}),/already exists/);
  assert.throws(()=>run('update',{source:a}),/ordinary file/);
  assert.throws(()=>run('uninstall'),/ordinary file/);
  assert.equal(fs.readFileSync(path.join(active,'original'),'utf8'),'keep');
});
test('bad candidate, modified active, invalid backup, and overlapping state all fail closed',t=>{
  const {run,source,active}=fixture(t);const a=source(1),b=source(2);
  run('install',{source:a});
  fs.writeFileSync(path.join(b,'package-lock.json'),'wrong');
  assert.throws(()=>run('update',{source:b}),/digest mismatch/);
  assert.equal(fs.readFileSync(path.join(active,'server.mjs'),'utf8'),'fixture 1');
  assert.throws(()=>run('rollback',{backupId:'../codex'}),/Invalid/);
  assert.throws(()=>run('uninstall',{stateHome:path.join(active,'state')}),/overlaps/);
  assert.throws(()=>run('uninstall',{taskHome:path.join(active,'new-task-state')}),/overlaps/);
  fs.writeFileSync(path.join(active,'server.mjs'),'locally edited');
  assert.throws(()=>run('uninstall'),/modified/);
  assert.equal(fs.readFileSync(path.join(active,'server.mjs'),'utf8'),'locally edited');
});
test('concurrent/stale operation lock cannot be bypassed; no automatic removal',t=>{
  const {run,source,backups,active}=fixture(t);run('install',{source:source(1)});
  const lock=path.join(backups,'.operation-lock');fs.mkdirSync(lock);
  assert.throws(()=>run('uninstall'),/operation locked/);
  assert.equal(fs.existsSync(lock),true);assert.equal(fs.existsSync(active),true);
});
test('rejects directory links and unexpected private files before replacing active',t=>{
  const {run,source,active}=fixture(t);const a=source(1),b=source(2);run('install',{source:a});
  fs.writeFileSync(path.join(b,'.env'),'do not copy');
  assert.throws(()=>run('update',{source:b}),/Unexpected private/);
  fs.unlinkSync(path.join(b,'.env'));
  fs.symlinkSync(a,path.join(b,'link'),'junction');
  assert.throws(()=>run('update',{source:b}),/Package link/);
  assert.equal(fs.readFileSync(path.join(active,'server.mjs'),'utf8'),'fixture 1');
});

test('a private home underneath an alias of the shared Codex home is rejected',t=>{
  const {home,source,run}=fixture(t),binding=runtime(home);
  const shared=path.join(home,'.codex'),alias=path.join(home,'shared-alias');
  fs.mkdirSync(path.join(shared,'nested'),{recursive:true});
  fs.symlinkSync(shared,alias,'junction');
  assert.throws(()=>run('install',{source:source(1),isolatedCodex:{...binding,home:path.join(alias,'nested')}}),/overlap/);
});

test('future state paths under existing directory aliases are resolved before install',t=>{
  const {home,run,source,active}=fixture(t);run('install',{source:source(1)});
  const alias=path.join(home,'alias');fs.symlinkSync(path.dirname(active),alias,'junction');
  assert.throws(()=>run('uninstall',{stateHome:path.join(alias,'codex','future','state')}),/overlaps/);
  assert.throws(()=>run('uninstall',{taskHome:path.join(alias,'codex','future','tasks')}),/overlaps/);
  assert.equal(fs.existsSync(active),true);
});
