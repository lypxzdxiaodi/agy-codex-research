import {statSync,realpathSync} from 'node:fs';
import {win32} from 'node:path';

const absolute = p => typeof p==='string' && win32.isAbsolute(p) && win32.parse(p).root.length>1 &&
  !/["\0\r\n]/.test(p);
const executable = p => {
  try { return statSync(p).isFile() ? realpathSync(p) : null; } catch { return null; }
};
// Windows cmd/PowerShell shims are deliberately not executed. The official
// native distribution can be supplied explicitly or located via absolute PATH.
export function resolveWindowsCodexBin(preferred='codex', {
  env=process.env, arch=process.arch, findFile=executable
}={}) {
  const validate = p => {
    if(!absolute(p)||win32.extname(p).toLowerCase()!=='.exe')return null;
    const found=findFile(p);
    return absolute(found)&&win32.extname(found).toLowerCase()==='.exe'?found:null;
  };
  if(preferred && !['codex','codex.exe'].includes(preferred.toLowerCase())){
    const found=validate(preferred);
    if(!found)throw Error('CODEX_BIN must point to an existing absolute native Windows .exe; shell shims are unsupported.');
    return found;
  }
  const value=Object.entries(env).find(([k])=>k.toLowerCase()==='path')?.[1]??'';
  const triple={x64:'x86_64-pc-windows-msvc',arm64:'aarch64-pc-windows-msvc'}[arch];
  for(let dir of value.split(';')){
    dir=dir.trim();
    if(dir.startsWith('"')&&dir.endsWith('"'))dir=dir.slice(1,-1);
    if(!absolute(dir))continue;
    const direct=validate(win32.join(dir,'codex.exe'));
    if(direct)return direct;
    if(!triple)continue;
    // Known npm distribution layouts only; never run a shim or npm at runtime.
    const npmRoots=[win32.join(dir,'node_modules','@openai')];
    if(win32.basename(dir)==='.bin')npmRoots.push(win32.join(win32.dirname(dir),'@openai'));
    for(const root of npmRoots)for(const aliasRoot of [
      win32.join(root,'codex','node_modules','@openai'),root
    ])for(const folder of ['codex','bin']){
      const candidate=validate(win32.join(aliasRoot,'codex-win32-'+arch,'vendor',triple,folder,'codex.exe'));
      if(candidate)return candidate;
    }
  }
  throw Error('Native Windows codex.exe not found; set CODEX_BIN to its absolute path. No shell fallback.');
}
