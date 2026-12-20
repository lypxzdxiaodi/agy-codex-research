import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {guardedEntry, hookConfig} from './guarded-entry.mjs';
import {lockSnapshot} from './capture-derived-lock.mjs';
import {guardedAppServer} from './guarded-app-server.mjs';
const here=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args=process.argv.slice(2), flag=args.includes('--windows');
const positional=args.filter(x=>x!=='--windows');
const vendored=path.join(here,'vendor','codex');
if(positional.length===0)positional.push(vendored,path.join(here,'dist','codex'));
else if(positional.length===1)positional.unshift(vendored);
try {
 if(positional.length!==2)throw Error('Usage: node scripts/assemble.mjs [UPSTREAM_CHECKOUT] [NEW_OUTPUT_DIRECTORY] [--windows]');
 const source=fs.realpathSync(positional[0]), dest=path.resolve(positional[1]);
 if(fs.existsSync(dest)||path.relative(source,dest)===''||!path.relative(source,dest).startsWith('..'+path.sep)&&path.relative(source,dest)!=='..'&&!path.isAbsolute(path.relative(source,dest)))throw Error('Destination must not exist and must be outside source');
 for(const f of ['LICENSE','NOTICE','plugin.json','mcp_config.json','package.json','server.mjs','README.md'])if(!fs.existsSync(path.join(source,f)))throw Error(`Missing upstream ${f}`);
 const read=f=>JSON.parse(fs.readFileSync(path.join(source,f),'utf8'));
 const manifest=read('plugin.json'), config=read('mcp_config.json'), pkg=read('package.json');
 if(manifest.name!=='codex'||pkg.name!=='codex-antigravity-plugin'||!config.mcpServers?.bridge)throw Error('Unrecognized upstream layout; review compatibility before assembly');
 if(manifest.version!=='0.2.1'||pkg.version!=='0.2.1')throw Error('Expected upstream 0.2.1; audit new version before changing this gate');
 for(const p of ['research-governance','skills/research-delegate','rules/research-governance.md','RESEARCH-EXTENSION.md','RESEARCH-THIRD-PARTY.md','RESEARCH-LICENSE','RESEARCH-BUILD.json','UPSTREAM-README.md'])if(fs.existsSync(path.join(source,p)))throw Error(`Upstream path collision: ${p}`);
 if(Object.keys(config.mcpServers).length!==1||config.mcpServers.research)throw Error('Unexpected upstream MCP inventory');
 if(fs.existsSync(path.join(source,'hooks.json')))throw Error('Upstream hook collision');
 const isVendored=fs.existsSync(vendored)&&source===fs.realpathSync(vendored);
 const pin=isVendored?JSON.parse(fs.readFileSync(path.join(here,'upstream-lock.json'),'utf8')):null;
 const original=fs.readFileSync(path.join(source,'server.mjs'),'utf8');
 if(original!==fs.readFileSync(path.join(vendored,'server.mjs'),'utf8'))throw Error('Unreviewed upstream server');
 const guarded=guardedEntry(original);
 const rev=fs.existsSync(path.join(source,'.git'))?spawnSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8'}):{status:1};
 const dirty=fs.existsSync(path.join(source,'.git'))?spawnSync('git',['-C',source,'status','--porcelain'],{encoding:'utf8'}):{status:1};
 if(fs.existsSync(path.join(source,'.git'))&&(rev.status!==0||dirty.status!==0||dirty.stdout.trim()))throw Error('Use a clean upstream checkout; commit or remove local changes before assembling');
 // Stage beside destination so a failed build does not leave a partially installed plugin.
 fs.mkdirSync(path.dirname(dest),{recursive:true});const tmp=fs.mkdtempSync(path.join(path.dirname(dest),'.research-build-'));
 try {
  fs.cpSync(source,tmp,{recursive:true,filter:p=>!['.git','node_modules'].includes(path.basename(p))&&!/^\.env(?:$|\.)/.test(path.basename(p))});
  fs.cpSync(path.join(here,'src'),path.join(tmp,'research-governance'),{recursive:true});
  fs.cpSync(path.join(here,'sidecars'),path.join(tmp,'sidecars'),{recursive:true});
  // Legacy developer-only MCP and CLI must not ship as host entrypoints.
  for(const p of ['server.mjs','cli.mjs'])fs.rmSync(path.join(tmp,'research-governance',p));
  // Remove only incompatible upstream host entrypoints from the staged output.
  // The reviewed vendor checkout, LICENSE and NOTICE remain untouched.
  for(const p of ['agents/codex.md','skills/codex-delegate','skills/codex-review'])fs.rmSync(path.join(tmp,p),{recursive:true,force:true});
  fs.copyFileSync(path.join(here,'overlay','preview-routing.md'),path.join(tmp,'rules','codex-routing.md'));
  fs.renameSync(path.join(tmp,'README.md'),path.join(tmp,'UPSTREAM-README.md'));
  fs.copyFileSync(path.join(here,'overlay','preview-readme.md'),path.join(tmp,'README.md'));
  manifest.description='Opt-in, conversation-scoped Gemini planning and Codex execution; native by default. Development build, not yet an installable preview.';
  manifest.suggestedPrompts=['Check the collaboration mode for this conversation before delegating.','Review the status of the explicitly owned Codex thread without starting another task.'];
  // The old research-delegate skill and governance rule used untrusted prepare/record.
  // The guarded routing rule and official panel are the only shipped guidance.
  fs.copyFileSync(path.join(here,'README.md'),path.join(tmp,'RESEARCH-EXTENSION.md'));
  fs.copyFileSync(path.join(here,'THIRD_PARTY.md'),path.join(tmp,'RESEARCH-THIRD-PARTY.md'));
  fs.copyFileSync(path.join(here,'LICENSE'),path.join(tmp,'RESEARCH-LICENSE'));
  const win=flag||process.platform==='win32';
  // Both host configurations and npm start/bin target the guarded entry.
  // Direct Node avoids an unverified alternate shell entry. Node must be on PATH.
  config.mcpServers.bridge.command='node';config.mcpServers.bridge.args=['${PLUGIN_ROOT}/server.mjs'];
  fs.writeFileSync(path.join(tmp,'server.mjs'),guarded);
  const appSource=fs.readFileSync(path.join(source,'lib','app-server.mjs'),'utf8');
  if(appSource!==fs.readFileSync(path.join(vendored,'lib','app-server.mjs'),'utf8'))throw Error('Unreviewed upstream App Server');
  fs.writeFileSync(path.join(tmp,'lib','app-server.mjs'),guardedAppServer(appSource));
  // Do not advertise blocked worktree actions as eager tools.
  delete config.mcpServers.bridge.tools?.codex_worktree;
  delete config.mcpServers.bridge.tools?.codex_review;
  // No model-facing legacy ledger server. Trusted management is exposed via the panel.
  config.mcpServers.panel={command:'node',args:['${PLUGIN_ROOT}/research-governance/panel-server.mjs'],timeoutSeconds:180};
  const write=(p,x)=>fs.writeFileSync(path.join(tmp,p),JSON.stringify(x,null,2)+'\n');
  write('plugin.json',manifest);
  write('mcp_config.json',config);
  write('hooks.json',hookConfig());
  // Apply the reviewed security override only to the assembled package.
  pkg.overrides={...pkg.overrides,'cross-spawn':'^7.1.1'};
  // ext-apps 1.x uses the existing MCP SDK 1.x and zod; pin the UI dependency.
  pkg.dependencies={...pkg.dependencies,'@modelcontextprotocol/ext-apps':'1.7.5'};
  pkg.devDependencies={...pkg.devDependencies,esbuild:'0.28.2'};
  pkg.scripts={...pkg.scripts,'build:panel':'node research-governance/panel-build.mjs'};
  write('package.json',pkg);
  // Exact audited bytes, including the platform optional dependencies; no install-time resolution.
  const lock=fs.readFileSync(path.join(here,'overlay','package-lock.json'));
  const lockEvidence=JSON.parse(fs.readFileSync(path.join(here,'overlay','package-lock.provenance.json'),'utf8'));
  const actualLock=lockSnapshot(fs.readFileSync(path.join(tmp,'package.json')),lock);
  if(actualLock.sha256!==lockEvidence.sha256||actualLock.bytes!==lockEvidence.bytes)throw Error('Pinned derived lock digest mismatch');
  fs.writeFileSync(path.join(tmp,'package-lock.json'),lock);
  write('RESEARCH-DEPENDENCIES.json',lockEvidence);
  write('RESEARCH-BUILD.json',{extension:'0.2.0-dev',upstreamVersion:pkg.version,upstreamCommit:pin?.commit??(rev.status===0?rev.stdout.trim():null),upstreamDirty:dirty.status===0?Boolean(dirty.stdout.trim()):null,windowsLauncher:win,guardedBridge:true,derivedLockSha256:actualLock.sha256});
  fs.renameSync(tmp,dest);
 }finally{if(fs.existsSync(tmp))fs.rmSync(tmp,{recursive:true,force:true});}
 console.log(`Assembled ${dest}. Inspect files and run npm ci / npm test in output before installation.`);
}catch(e){console.error(e.message);process.exitCode=1;}
