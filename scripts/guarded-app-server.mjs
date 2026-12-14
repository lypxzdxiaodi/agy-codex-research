// Transform the reviewed staged copy only; keep vendor source untouched.
export function guardedAppServer(source){
  source=source.replaceAll('\r\n','\n');
  const once=(a,b)=>{
    if(source.split(a).length!==2)throw Error('Pinned App Server anchor changed');
    source=source.replace(a,b);
  };
  once("import { spawn } from 'node:child_process';",
    "import { spawn } from 'node:child_process';\nimport { resolveWindowsCodexBin } from '../research-governance/windows-codex-bin.mjs';");
  once("export function resolveCodexBin(preferred = 'codex') {",
    "export function resolveCodexBin(preferred = 'codex') {\n  if (process.platform === 'win32') return resolveWindowsCodexBin(preferred);");
  // Do not make native-mode MCP startup depend on an installed Codex executable.
  once('this.bin = resolveCodexBin(bin);',
    "this.bin = process.platform === 'win32' ? (bin || 'codex') : resolveCodexBin(bin);");
  once("    const proc = spawn(this.bin, ['app-server'], {",
    "    if (process.platform === 'win32') this.bin = resolveCodexBin(this.bin);\n    const proc = spawn(this.bin, ['app-server'], {");
  once("  const existing = (baseEnv.PATH || '').split(delimiter).filter(Boolean);",
    "  const pathValue = process.platform === 'win32' ? Object.entries(baseEnv).find(([k]) => k.toLowerCase() === 'path')?.[1] : baseEnv.PATH;\n  const existing = (pathValue || '').split(delimiter).filter(Boolean);");
  once("  fallback.push(dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin');",
    "  fallback.push(dirname(process.execPath));\n  if (process.platform !== 'win32') fallback.push('/opt/homebrew/bin', '/usr/local/bin');");
  once("  return { ...baseEnv, PATH: merged.join(delimiter) };",
    "  const result = {...baseEnv};\n  if (process.platform === 'win32') for (const key of Object.keys(result)) if (key.toLowerCase() === 'path') delete result[key];\n  return { ...result, PATH: merged.join(delimiter) };");
  return source;
}
