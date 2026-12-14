import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {validateDerivedLock,lockSnapshot} from '../scripts/capture-derived-lock.mjs';
const pkg={name:'fixture',version:'1.0.0',dependencies:{a:'1.0.0'},devDependencies:{b:'2.0.0'}};
const lock={name:pkg.name,version:pkg.version,lockfileVersion:3,packages:{
  '':structuredClone(pkg),
  'node_modules/a':{version:'1.0.0',resolved:'https://registry.npmjs.org/a/-/a-1.0.0.tgz',integrity:'sha512-YQ=='},
  'node_modules/b':{version:'2.0.0',resolved:'https://registry.npmjs.org/b/-/b-2.0.0.tgz',integrity:'sha512-Yg==',dev:true}
}};
test('capture verifies exact assembled root and hashes original lock bytes',()=>{
  assert.equal(validateDerivedLock(pkg,lock),lock);
  const bytes=Buffer.from(JSON.stringify(lock,null,2)+'\n');
  assert.deepEqual(lockSnapshot(Buffer.from(JSON.stringify(pkg)),bytes),
    {sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length});
});
test('reject stale root, nonregistry source, missing integrity, links and path traversal',()=>{
  const mutations=[
    x=>x.lockfileVersion=2,
    x=>x.packages[''].devDependencies.b='3.0.0',
    x=>x.packages[''].dependencies.c='1.0.0',
    x=>x.packages['node_modules/a'].resolved='https://example.com/a.tgz',
    x=>x.packages['node_modules/a'].resolved='https://registry.npmjs.org/a?secret=1',
    x=>delete x.packages['node_modules/a'].integrity,
    x=>x.packages['node_modules/a'].link=true,
    x=>x.packages['node_modules/../escape']=x.packages['node_modules/a']
  ];
  for(const mutate of mutations){const copy=structuredClone(lock);mutate(copy);assert.throws(()=>validateDerivedLock(pkg,copy));}
});
