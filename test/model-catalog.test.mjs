import test from 'node:test';
import assert from 'node:assert/strict';
import { readModelCatalog, modelCatalogReader, exactModelPreference, requireModelPreference } from '../src/model-catalog.mjs';
import { ControlPanel } from '../src/control-panel.mjs';
const entry = (model, extra = {}) => ({
  id: 'entry-' + model, model, displayName: 'Display ' + model, hidden: false,
  supportedReasoningEfforts: [{ reasoningEffort: 'fixture-effort' }],
  defaultReasoningEffort: 'fixture-effort', ...extra
});
test('catalog uses wire model, follows cursor, excludes hidden options', async () => {
  const calls = [];
  const result = await readModelCatalog(async (method, params) => {
    calls.push([method, params]);
    return params.cursor ? { data: [entry('model-b')], nextCursor: null }
      : { data: [entry('model-a'), entry('hidden', { hidden: true })], nextCursor: 'next-page' };
  });
  assert.deepEqual(calls, [
    ['model/list', { includeHidden: false, limit: 50 }],
    ['model/list', { includeHidden: false, limit: 50, cursor: 'next-page' }]
  ]);
  assert.deepEqual(result, ['model-a','model-b'].map(model => ({
    model, name: 'Display ' + model, efforts: ['fixture-effort'], defaultEffort: 'fixture-effort'
  })));
});
test('catalog rejects invalid, duplicate, truncated and looping responses', async () => {
  for (const data of [
    [entry('a',{model:undefined})], [entry('a'),entry('a')],
    [entry('a',{defaultReasoningEffort:'not-listed'})],
    [entry('a',{supportedReasoningEfforts:[{}]})], [entry('a',{model:'bad\nmodel'})]
  ]) await assert.rejects(readModelCatalog(async () => ({data,nextCursor:null})));
  await assert.rejects(readModelCatalog(async () => ({data:[]})));
  await assert.rejects(readModelCatalog(async () => ({data:[],nextCursor:'loop'})));
  let count=0;
  await assert.rejects(readModelCatalog(async () => ({data:[],nextCursor:String(++count)})));
  assert.equal(count,4);
});
test('read-only reader closes its connection on success, failure or cancellation', async () => {
  for (const scenario of ['success','failure','cancel']) {
    const controller=new AbortController(), methods=[];
    let closed=0;
    const reader=modelCatalogReader(()=>({
      async call(method) {
        methods.push(method);
        if(scenario==='failure') throw Error('unavailable');
        if(scenario==='cancel') controller.abort();
        return {data:[],nextCursor:null};
      },
      async close(){closed++;}
    }));
    if(scenario==='success') assert.deepEqual(await reader(controller.signal),[]);
    else await assert.rejects(reader(controller.signal));
    assert.deepEqual(methods,['model/list']); assert.equal(closed,1);
  }
});
test('panel catalog requires exact local consent and holds busy gate during query', async () => {
  let calls=0, finish;
  const blocked = new ControlPanel(null,null,async()=>({decision:'view'}),async()=>{calls++;return [];});
  await assert.rejects(blocked.models({})); assert.equal(calls,0);
  const panel = new ControlPanel(null,null,async p=>{
    assert.equal(p.kind,'panel-models'); return {decision:'view-models'};
  },async()=>{calls++;return new Promise(r=>{finish=r;});});
  await assert.rejects(panel.models({approved:true})); assert.equal(calls,0);
  const pending=panel.models({});
  await new Promise(r=>setImmediate(r));
  await assert.rejects(panel.models({})); assert.equal(calls,1);
  finish([]); assert.deepEqual(await pending,{models:[]});
  const controller=new AbortController();
  const cancelled=panel.models({},controller.signal);
  await new Promise(r=>setImmediate(r));
  controller.abort(); finish([]);
  await assert.rejects(cancelled);
});

test('exact preference never falls back to a suggested default or coerces an effort', () => {
  const profile = { model: 'wire', effort: 'high' };
  const catalog = [{ model: 'wire', name: 'Display', efforts: ['low', 'high'], defaultEffort: 'low' }];
  assert.deepEqual(requireModelPreference(profile, catalog), profile);
  for (const p of [null, {}, { model: 'wire' }, { ...profile, approved: true }, { ...profile, model: 'Display' }, { ...profile, effort: 'unknown' }, { ...profile, effort: 'high\n' }]) {
    assert.throws(() => requireModelPreference(p, catalog));
  }
  assert.throws(() => exactModelPreference({ ...profile, serviceTier: 'fast' }));
  assert.throws(() => requireModelPreference(profile, []));
  assert.throws(() => requireModelPreference(profile, [...catalog, ...catalog]));
});
