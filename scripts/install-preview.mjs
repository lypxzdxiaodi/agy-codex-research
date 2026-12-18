// Manual local-folder installation, not an Antigravity host API.
// Never run during an active host/worker; the operator must independently verify quiescence.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const marker='RESEARCH-INSTALLED.json';
const pin='ebdbfadab300f50eb6b9e0535767bfc57dbcafab';
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const versionPattern=/^\d+\.\d+\.\d+-preview\.\d+$/;
function stat(p){try{return fs.lstatSync(p)}catch(e){if(e.code==='ENOENT')return null;throw e}}
function directory(p){const s=stat(p);if(!s?.isDirectory()||s.isSymbolicLink())throw Error('Expected ordinary directory: '+p);return p}
function childDir(parent,name){const p=path.join(directory(parent),name);if(!stat(p))fs.mkdirSync(p);return directory(p)}
function readFile(p){const s=stat(p);if(!s?.isFile()||s.isSymbolicLink())throw Error('Expected ordinary file: '+p);return fs.readFileSync(p)}
function json(p){return JSON.parse(readFile(p).toString('utf8'))}
function sha(bytes){return createHash('sha256').update(bytes).digest('hex')}
// Resolve existing ancestors too: e.g. macOS /var vs /private/var with a new state leaf.
function canonicalFuture(p){
  p=path.resolve(p);const suffix=[];
  while(!stat(p)){const parent=path.dirname(p);if(parent===p)throw Error('Cannot resolve path');suffix.unshift(path.basename(p));p=parent}
  // Resolve Windows short names (e.g. RUNNER~1) the same way as CLI paths.
  return path.join(fs.realpathSync.native(p),...suffix);
}
function overlap(a,b){
  // Conservative case folding also prevents case-alias conflicts on Windows/macOS.
  const x=path.resolve(a).toLowerCase(),y=path.resolve(b).toLowerCase();
  const within=(p,q)=>{const r=path.relative(p,q);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep))};
  return within(x,y)||within(y,x);
}
function inspect(root,{copyTo,source=false}={}){
  directory(root);const hash=createHash('sha256');
  function walk(dir,parts=[]){
    const names=fs.readdirSync(dir).sort();
    const lower=new Set();
    for(const name of names){
      const key=name.toLowerCase();
      if(lower.has(key))throw Error('Case-colliding package names');lower.add(key);
      if(parts.length===0&&name===marker){if(source)throw Error('Source must not be an installed directory');continue}
      // npm's executable shims are not used by the direct Node host entry.
      if(source&&name==='.bin'&&parts.includes('node_modules'))continue;
      if(name==='.git'||/^\.env(?:$|\.)/i.test(name))throw Error('Unexpected private/package metadata: '+name);
      const p=path.join(dir,name),next=[...parts,name],dest=copyTo&&path.join(copyTo,...next),s=stat(p);
      if(!s||s.isSymbolicLink())throw Error('Package link or missing path: '+next.join('/'));
      if(s.isDirectory()){
        hash.update(JSON.stringify(['d',next])+'\n');if(dest)fs.mkdirSync(dest);walk(p,next);
      }else if(s.isFile()){
        const bytes=readFile(p);hash.update(JSON.stringify(['f',next,bytes.length,sha(bytes)])+'\n');
        if(dest)fs.writeFileSync(dest,bytes,{flag:'wx',mode:s.mode&0o777});
      }else throw Error('Unsupported package entry: '+next.join('/'));
    }
  }
  walk(root);return hash.digest('hex');
}
function validate(root){
  const build=json(path.join(root,'RESEARCH-BUILD.json')),manifest=json(path.join(root,'plugin.json'));
  if(!versionPattern.test(build.extension)||manifest.version!==build.extension||manifest.name!=='codex'||
    build.upstreamCommit!==pin||build.guardedBridge!==true)throw Error('Not a versioned guarded preview candidate');
  if(sha(readFile(path.join(root,'package-lock.json')))!==build.derivedLockSha256)throw Error('Dependency lock digest mismatch');
  for(const f of ['LICENSE','NOTICE','RESEARCH-LICENSE','server.mjs','hooks.json','mcp_config.json',
    'research-governance/panel-server.mjs','research-governance/panel.html',
    'node_modules/@modelcontextprotocol/sdk/package.json','node_modules/@modelcontextprotocol/ext-apps/package.json',
    'node_modules/zod/package.json'])readFile(path.join(root,f));
  return build.extension;
}
function managed(root){
  directory(root);const meta=json(path.join(root,marker));
  if(meta.schema!==1||meta.version!==validate(root)||meta.digest!==inspect(root))throw Error('Installed package not recognized or modified: '+root);
  return meta;
}
function move(from,to){
  if(stat(to))throw Error('Refusing to replace existing path: '+to);
  fs.renameSync(from,to);
}
function restoreOrThrow(error,backup,active){
  if(backup&&!stat(active)){
    try{move(backup,active)}catch(e){throw Error('Activation failed; automatic restore failed. Preserve '+backup+'; '+e.message,{cause:error})}
  }
  throw error;
}
// Read only the two paths from an integrity-checked installation. Never
// persist the invoking shell's environment, credentials or approval settings.
function installedBinding(active){
  const {bridge,panel}=json(path.join(active,'mcp_config.json')).mcpServers;
  const env=bridge?.env;
  if(![env,panel?.env].some(e=>e && ('CODEX_BIN' in e || 'CODEX_HOME' in e || 'CODEX_SQLITE_HOME' in e)))return;
  if(!env?.CODEX_BIN || !env.CODEX_HOME || [env,panel?.env].some(e=>
    e?.CODEX_BIN!==env.CODEX_BIN || e.CODEX_HOME!==env.CODEX_HOME || e.CODEX_SQLITE_HOME!==env.CODEX_HOME))
    throw Error('Incomplete isolated Codex binding. Specify --isolated-codex to rebind.');
  return {bin:env.CODEX_BIN,home:env.CODEX_HOME};
}
function isolatedPaths({bin,home},root,protectedPaths){
  for(const p of [bin,home]){
    if(typeof p!=='string'||!path.isAbsolute(p)||/[\0\r\n$]/.test(p)||
      (process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(p)))throw Error('Expected absolute local Codex paths');
  }
  const file=stat(bin);
  if(!file?.isFile()||file.isSymbolicLink()||!/^codex\.exe$/i.test(path.basename(bin)))
    throw Error('Expected native codex.exe file');
  const exe=fs.realpathSync.native(bin),dir=fs.realpathSync.native(directory(home));
  if(overlap(dir,canonicalFuture(path.join(root,'.codex')))||overlap(dir,exe)||
     protectedPaths.some(p=>overlap(p,dir)||overlap(p,exe)))throw Error('Isolated Codex paths overlap protected paths');
  return {CODEX_BIN:exe,CODEX_HOME:dir,CODEX_SQLITE_HOME:dir};
}
function bindServers(stage,paths){
  const file=path.join(stage,'mcp_config.json'),config=json(file);
  for(const name of ['bridge','panel']){
    const server=config.mcpServers?.[name];
    if(!server || server.command!=='node')throw Error('Missing expected Codex MCP service: '+name);
    server.env={...server.env,...paths};
  }
  fs.writeFileSync(file,JSON.stringify(config,null,2)+'\n');
}
export function managePreview({action,source,backupId,isolatedCodex,hostStopped=false,home=os.homedir(),stateHome=process.env.AGY_RESEARCH_SESSION_HOME,taskHome=process.env.AGY_RESEARCH_HOME}={}){
  if(hostStopped!==true)throw Error('Close Antigravity and independently verify all related workers have stopped; explicit --host-stopped required');
  if(!['install','update','uninstall','rollback'].includes(action))throw Error('Unknown preview action');
  if(isolatedCodex!==undefined && !source)throw Error('Binding requires install or update');
  if((action==='install'||action==='update')!==Boolean(source)||(action==='rollback')!==Boolean(backupId)||
     (backupId&&!idPattern.test(backupId)))throw Error('Invalid source or backup ID for action');
  const root=fs.realpathSync.native(directory(home)),configPath=path.join(root,'.gemini','config');
  const activePath=path.join(configPath,'plugins','codex'),archivePath=path.join(configPath,'agy-codex-research-backups');
  for(const state of [path.join(root,'.agy-codex-research'),...(stateHome?[stateHome]:[]),...(taskHome?[taskHome]:[])]){
    const resolved=canonicalFuture(state);
    if(overlap(resolved,activePath)||overlap(resolved,archivePath))throw Error('Runtime state overlaps plugin or backup path; refusing modification');
  }
  const src=source?fs.realpathSync.native(directory(path.resolve(source))):null;
  if(src&&(overlap(src,activePath)||overlap(src,archivePath)))throw Error('Source overlaps managed plugin or backup path');
  const config=childDir(childDir(root,'.gemini'),'config'),plugins=childDir(config,'plugins'),archives=childDir(config,'agy-codex-research-backups');
  const active=path.join(plugins,'codex'),lock=path.join(archives,'.operation-lock');
  try{fs.mkdirSync(lock)}catch(e){if(e.code==='EEXIST')throw Error('Installation operation locked; preserve lock and inspect before manual recovery');throw e}
  let stage=null,archived=null;
  try{
    const exists=Boolean(stat(active));
    if(action==='install'&&exists)throw Error('Plugin codex already exists; no automatic takeover');
    if((action==='update'||action==='uninstall')&&!exists)throw Error('No managed installation to change');
    if(exists)managed(active);
    let candidate=null,version=null;
    if(src){
      const binding=isolatedCodex ?? (exists ? installedBinding(active) : undefined);
      const paths=binding && isolatedPaths(binding,root,[src,activePath,archivePath]);
      stage=fs.mkdtempSync(path.join(archives,'.stage-'));
      const sourceDigest=inspect(src,{source:true,copyTo:stage});
      version=validate(stage);
      if(sourceDigest!==inspect(stage))throw Error('Staged copy differs from prepared candidate');
      if(paths)bindServers(stage,paths);
      const digest=paths?inspect(stage):sourceDigest;
      fs.writeFileSync(path.join(stage,marker),JSON.stringify({schema:1,version,digest})+'\n',{flag:'wx'});
      managed(stage);candidate=stage;
    }else if(action==='rollback'){
      candidate=path.join(archives,backupId);version=managed(candidate).version;
    }
    if(exists){const id=randomUUID();archived=path.join(archives,id);move(active,archived)}
    if(candidate){
      try{move(candidate,active)}catch(e){restoreOrThrow(e,archived,active)}
      if(candidate===stage)stage=null;
    }
    return {action,version,active: candidate?active:null,backupId:archived?path.basename(archived):null};
  }finally{
    // Only this invocation's private, newly created stage is removed. Never delete an active or archived tree.
    if(stage)fs.rmSync(stage,{recursive:true,force:true});
    fs.rmdirSync(lock);
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const [action,arg,flag,...rest]=process.argv.slice(2);
    const noArg=action==='uninstall';
    const bind=rest.length===3 && rest[0]==='--isolated-codex' && ['install','update'].includes(action);
    if((rest.length&&!bind)||(noArg?flag!==undefined:flag!=='--host-stopped')||(noArg&&arg!=='--host-stopped'))throw Error('Usage: node install-preview.mjs install|update PREPARED_DIRECTORY --host-stopped [--isolated-codex ABSOLUTE_CODEX_EXE ABSOLUTE_HOME]; uninstall --host-stopped; rollback BACKUP_ID --host-stopped');
    console.log(JSON.stringify(managePreview({action,isolatedCodex:bind?{bin:rest[1],home:rest[2]}:undefined,source:['install','update'].includes(action)?arg:undefined,
      backupId:action==='rollback'?arg:undefined,hostStopped:true}),null,2));
  }catch(e){console.error(e.message);process.exitCode=1}
}
