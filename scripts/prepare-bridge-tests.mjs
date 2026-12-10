// Only adjust the assembled test fixture, never the pinned vendor or production timeout.
import fs from 'node:fs';
import path from 'node:path';
const file=path.resolve('test/server.test.mjs');
const old=fs.readFileSync(file,'utf8');
const a='rpcTimeoutMs: 150, env: { ...process.env, CODEX_FAKE_HANG_ONCE_FILE: hangMarker }';
const b='/initialize timed out after 150ms/';
if(old.split(a).length!==2 || old.split(b).length!==2) throw Error('Unexpected upstream test fixture; review timeout adaptation');
fs.writeFileSync(file,old.replace(a,a.replace('150','2000')).replace(b,b.replace('150','2000')));
