// Produce an uninstalled candidate bundle; dependency install is per target platform.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const version='0.3.0-preview.11';
const [out,...extra]=process.argv.slice(2);
if(!out||extra.length)throw Error('Usage: node scripts/build-preview.mjs NEW_BUNDLE_DIRECTORY');
const dest=path.resolve(out);
function git(args){const r=spawnSync('git',args,{cwd:root,encoding:'utf8'});if(r.status!==0)throw Error('Git evidence unavailable');return r.stdout.trim()}
const commit=git(['rev-parse','HEAD']);
if(!/^[0-9a-f]{40}$/.test(commit)||git(['status','--porcelain','--untracked-files=no']))throw Error('Build from a clean tracked checkout');
if(process.env.GITHUB_SHA&&process.env.GITHUB_SHA!==commit)throw Error('Checkout does not match CI commit');
if(fs.existsSync(dest))throw Error('Bundle directory must not exist');
fs.mkdirSync(path.dirname(dest),{recursive:true});
const scratch=fs.mkdtempSync(path.join(path.dirname(dest),'.preview-build-'));
try{
  const assembly=path.join(scratch,'assembly'),bundle=path.join(scratch,'bundle'),plugin=path.join(bundle,'plugin');
  const run=spawnSync(process.execPath,[path.join(root,'scripts','assemble.mjs'),assembly],{cwd:root,stdio:'inherit'});
  if(run.status!==0)throw Error('Assembly failed');
  fs.mkdirSync(plugin,{recursive:true});
  // Explicit runtime inventory. No upstream launcher, unguarded developer tests, checkout or credentials.
  for(const name of ['LICENSE','NOTICE','UPSTREAM-README.md','RESEARCH-LICENSE','RESEARCH-THIRD-PARTY.md',
    'RESEARCH-DEPENDENCIES.json','RESEARCH-BUILD.json','plugin.json','mcp_config.json','hooks.json',
    'package.json','package-lock.json','server.mjs','lib','assets','rules','research-governance','sidecars']){
    fs.cpSync(path.join(assembly,name),path.join(plugin,name),{recursive:true,errorOnExist:true,force:false,
      filter:p=>{const s=fs.lstatSync(p);if(s.isSymbolicLink()||(!s.isDirectory()&&!s.isFile()))throw Error('Unexpected assembly entry');return true}});
  }
  const read=f=>JSON.parse(fs.readFileSync(path.join(plugin,f),'utf8'));
  const write=(f,v)=>fs.writeFileSync(path.join(plugin,f),JSON.stringify(v,null,2)+'\n');
  const manifest=read('plugin.json'),metadata=read('RESEARCH-BUILD.json');
  manifest.version=version;manifest.displayName='Codex Research';
  manifest.description='Opt-in conversation-scoped Gemini planning and Codex execution with optional task governance. Guarded preview candidate; native by default.';
  // Keep original machine ID and attribution; package.json and its audited lock stay byte-for-byte pinned.
  metadata.extension=version;metadata.sourceCommit=commit;metadata.portable=true;delete metadata.windowsLauncher;
  write('plugin.json',manifest);write('RESEARCH-BUILD.json',metadata);
  fs.copyFileSync(path.join(root,'overlay','candidate-readme.md'),path.join(plugin,'README.md'));
  fs.copyFileSync(path.join(root,'scripts','install-preview.mjs'),path.join(bundle,'install-preview.mjs'));
  fs.copyFileSync(path.join(root,'overlay','candidate-readme.md'),path.join(bundle,'README.md'));
  fs.writeFileSync(path.join(bundle,'BUILD.json'),JSON.stringify({version,sourceCommit:commit,pluginDirectory:'plugin',
    dependencyLockSha256:metadata.derivedLockSha256,kind:'uninstalled-preview-candidate'},null,2)+'\n');
  fs.renameSync(bundle,dest);
}finally{fs.rmSync(scratch,{recursive:true,force:true})}
console.log('Built uninstalled preview candidate '+version+' from '+commit);
