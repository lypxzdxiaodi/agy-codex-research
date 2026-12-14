import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const canonicalMap = x => JSON.stringify(Object.entries(x ?? {}).sort(([a],[b])=>a.localeCompare(b)));
export function validateDerivedLock(pkg, lock) {
  const root=lock?.packages?.[''];
  if(lock?.lockfileVersion!==3 || !root || lock.name!==pkg.name || lock.version!==pkg.version ||
      root.name!==pkg.name || root.version!==pkg.version) throw Error('Lock identity mismatch');
  for(const field of ['dependencies','devDependencies','optionalDependencies','peerDependencies','engines','bin'])
    if(canonicalMap(root[field])!==canonicalMap(pkg[field])) throw Error('Lock root mismatch: '+field);
  for(const [name, entry] of Object.entries(lock.packages)) {
    if(name==='') continue;
    if(!name.startsWith('node_modules/') || name.split('/').some(p=>!p||p==='.'||p==='..') ||
       !entry || entry.link || typeof entry.version!=='string' ||
       typeof entry.resolved!=='string' || !entry.resolved.startsWith('https://registry.npmjs.org/') ||
       typeof entry.integrity!=='string' || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(entry.integrity))
      throw Error('Unapproved lock entry: '+name);
    const url=new URL(entry.resolved);
    if(url.origin!=='https://registry.npmjs.org'||url.username||url.password||url.search||url.hash)
      throw Error('Unapproved lock registry URL: '+name);
  }
  return lock;
}
export function lockSnapshot(pkgBytes,lockBytes) {
  validateDerivedLock(JSON.parse(pkgBytes.toString('utf8')),JSON.parse(lockBytes.toString('utf8')));
  return {sha256:createHash('sha256').update(lockBytes).digest('hex'),bytes:lockBytes.length};
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [assembled,output]=process.argv.slice(2);
  if(!assembled||!output)throw Error('Usage: capture-derived-lock.mjs ASSEMBLED NEW_EVIDENCE_DIR');
  const pkg=readFileSync(path.join(assembled,'package.json'));
  const lock=readFileSync(path.join(assembled,'package-lock.json'));
  const snapshot=lockSnapshot(pkg,lock);
  mkdirSync(output,{recursive:false});
  writeFileSync(path.join(output,'package-lock.json'),lock,{flag:'wx'});
  writeFileSync(path.join(output,'sha256.json'),JSON.stringify(snapshot,null,2)+'\n',{flag:'wx'});
  // Public package metadata only, not environment, auth or project state.
  // Chunk to keep exact bytes recoverable from hosted logs as well as the artifact.
  console.log('AGY_LOCK_BEGIN '+JSON.stringify(snapshot));
  const encoded=lock.toString('base64');
  for(let i=0;i<encoded.length;i+=2048)console.log('AGY_LOCK_PART '+encoded.slice(i,i+2048));
  console.log('AGY_LOCK_END '+snapshot.sha256);
}
