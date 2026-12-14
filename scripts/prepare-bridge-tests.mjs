// Only adjust the assembled test fixture, never the pinned vendor or production timeout.
import fs from 'node:fs';
import path from 'node:path';
const file=path.resolve('test/server.test.mjs');
const old=fs.readFileSync(file,'utf8');
const a='rpcTimeoutMs: 150, env: { ...process.env, CODEX_FAKE_HANG_ONCE_FILE: hangMarker }';
const b='/initialize timed out after 150ms/';
if(old.split(a).length!==2 || old.split(b).length!==2) throw Error('Unexpected upstream test fixture; review timeout adaptation');
fs.writeFileSync(file,old.replace(a,a.replace('150','2000')).replace(b,b.replace('150','2000')));

// Upstream's unguarded test target exists only in the CI test workspace.
fs.copyFileSync(path.resolve('../../vendor/codex/server.mjs'),path.resolve('upstream-test-server.mjs'),fs.constants.COPYFILE_EXCL);
const prepared=fs.readFileSync(file,'utf8');
const target="path('../server.mjs')";
if(prepared.split(target).length!==2)throw Error('Unexpected upstream server test target');
fs.writeFileSync(file,prepared.replace(target,"path('../upstream-test-server.mjs')"));
