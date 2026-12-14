// No login, model calls or project access. Use only a new isolated CI home.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
if(process.platform!=='win32')throw Error('Windows native smoke only');
const [assembled,prefix,expectedVersion]=process.argv.slice(2);
if(!assembled||!prefix||!expectedVersion)throw Error('Usage: smoke ASSEMBLY NPM_PREFIX VERSION');
const home=mkdtempSync(path.join(tmpdir(),'agy-native-smoke-'));
const originalPath=process.env.PATH;
let app;
try {
  process.env.PATH=path.resolve(prefix)+path.delimiter+(originalPath??'');
  const {AppServer,resolveCodexBin}=await import(pathToFileURL(path.resolve(assembled,'lib/app-server.mjs')));
  const executable=resolveCodexBin('codex');
  const relative=path.relative(path.resolve(prefix),executable);
  assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Expected isolated npm native executable');
  assert.equal(path.extname(executable).toLowerCase(),'.exe');
  const codexHome=path.join(home,'codex');mkdirSync(codexHome);
  const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,CODEX_HOME:codexHome,
    APPDATA:home,LOCALAPPDATA:home,TEMP:home,TMP:home};
  for(const key of ['SystemRoot','WINDIR','PATHEXT','COMSPEC','SystemDrive'])if(process.env[key])env[key]=process.env[key];
  const version=spawnSync(executable,['--version'],{env,encoding:'utf8',timeout:15000});
  assert.equal(version.status,0,version.error?.message??version.stderr);
  assert.ok(version.stdout.includes(expectedVersion),'Wrong native executable version');
  app=new AppServer('codex',{onNotification(){},onServerRequest(){throw Error('Unexpected server request during initialize');},onExit(){}},{env,rpcTimeoutMs:15000});
  await app.start(); // initialize and initialized only
  const proc=app.proc;
  assert.ok(proc?.pid>0);
  assert.equal(app.bin,executable);
  await app.close();
  if(proc.exitCode===null&&proc.signalCode===null)throw Error('Native App Server exit not witnessed');
  console.log('Verified real Windows native Codex executable '+expectedVersion+' initialize/initialized and child exit; no inference.');
}finally {
  if(app?.proc)await app.close();
  process.env.PATH=originalPath??'';
  rmSync(home,{recursive:true,force:true});
}
