import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolveWindowsCodexBin} from '../src/windows-codex-bin.mjs';
import {guardedAppServer} from '../scripts/guarded-app-server.mjs';
const fixture=(paths,env={Path:'relative;C:\\Tools;D:\\Npm'})=>({
  env,arch:'x64',findFile:p=>paths.includes(p)?p:null
});
test('native Windows executable lookup never invokes shell shims or cwd fallback',()=>{
  const exe='C:\\Tools\\codex.exe';
  assert.equal(resolveWindowsCodexBin('codex',fixture([exe])),exe);
  assert.equal(resolveWindowsCodexBin(exe,fixture([exe])),exe);
  for(const invalid of ['C:\\Tools\\codex.cmd','C:\\Tools\\codex.bat','relative\\codex.exe','\\codex.exe','C:\\missing.exe'])
    assert.throws(()=>resolveWindowsCodexBin(invalid,fixture([exe])));
  assert.throws(()=>resolveWindowsCodexBin('codex',fixture(['relative\\codex.exe','C:\\Tools\\codex.cmd'])));
});
test('known official npm layout can resolve native executable without running npm',()=>{
  for(const layout of ['codex','bin']){
    const exe='D:\\Npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\'+layout+'\\codex.exe';
    assert.equal(resolveWindowsCodexBin('codex',fixture([exe])),exe);
  }
  const exe='D:\\Npm\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\codex\\codex.exe';
  assert.equal(resolveWindowsCodexBin('codex',fixture([exe],{PATH:'"D:\\Npm\\node_modules\\.bin"'})),exe);
});
test('staged App Server transform is exact and defers Windows resolution until start',()=>{
  const source=readFileSync(new URL('../vendor/codex/lib/app-server.mjs',import.meta.url),'utf8').replaceAll('\r\n','\n');
  const staged=guardedAppServer(source);
  assert.equal(staged,guardedAppServer(source.replaceAll('\n','\r\n')));
  assert.match(staged,/this\.bin = process\.platform === 'win32' \? \(bin \|\| 'codex'\)/);
  assert.match(staged,/if \(process\.platform === 'win32'\) this\.bin = resolveCodexBin\(this\.bin\);/);
  assert.throws(()=>guardedAppServer(source.replace('this.bin = resolveCodexBin(bin);','changed')));
});
