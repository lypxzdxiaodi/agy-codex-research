import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionPolicy } from '../src/session-policy.mjs';
import { WorkspaceReservations } from '../src/workspace-reservations.mjs';
import { ControlPanel } from '../src/control-panel.mjs';

const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const unknown = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
function setup(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-panel-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const cwd = path.join(base, 'workspace');
  fs.mkdirSync(cwd);
  const policy = new SessionPolicy(path.join(base, 'state'));
  policy.observe(a, cwd); policy.observe(b, cwd);
  const reservations = new WorkspaceReservations(policy);
  return { policy, reservations, cwd };
}

test('combined catalog scope requires explicit confirmation and tolerates offline CLI',async t=>{
 const {policy,reservations}=setup(t);
 let allowed=false,reads=0;
 const panel=new ControlPanel(policy,reservations,async p=>{
   assert.equal(p.includeModels,true);assert.match(p.scope,/Codex models/);
   return {decision:allowed?'view':'cancel'};
 },async()=>{reads++;if(reads>1)throw Error('offline');return []});
 await assert.rejects(panel.list({includeModels:true}));assert.equal(reads,0);
 allowed=true;
 assert.deepEqual((await panel.list({includeModels:true})).models,[]);
 const degraded=await panel.list({includeModels:true});
 assert.equal(degraded.models,null);assert.equal(degraded.conversations.length,2);assert.equal(degraded.selection,null);
});
test('explicit local consent for bounded observation; never select by recency or disclose raw state', async t => {
  const { policy, reservations, cwd } = setup(t);
  const seen = [];
  const panel = new ControlPanel(policy, reservations, async p => { seen.push(p); return { decision: 'view' }; });
  await assert.rejects(new ControlPanel(policy, reservations).list({}));
  await assert.rejects(panel.list({ approved: true }));
  assert.equal(seen.length, 0);
  policy.setMode(a, 'hybrid', 0);
  const r = reservations.reserve({ conversationId: a, revision: 1, cwd });
  reservations.bindThread(r.id, 'thread-a');
  const out = await panel.list({});
  assert.equal(seen[0].kind, 'panel-access');
  assert.equal(out.selection, null);
  assert.deepEqual(out.conversations.map(s => s.conversationId), [a,b]);
  assert.deepEqual(out.conversations[0].ownedThreadIds, ['thread-a']);
  assert.deepEqual(out.conversations[0].reservation, { state: 'reserved', threadId: 'thread-a' });
  assert.deepEqual(out.conversations[1].ownedThreadIds, []);
  assert.equal(out.conversations[0].modelPreference,null);
  assert.equal(out.conversations[1].modelPreference,null);
  assert.equal(out.conversations[1].reservation, null);
  assert.ok(!JSON.stringify(out).includes(r.id));
  assert.ok(!JSON.stringify(out).includes('appliedRevision'));
  assert.equal(policy.read(b).mode, 'native');
});

test('mode change is exact, locally confirmed, durable and does not release existing work', async t => {
  const { policy, reservations, cwd } = setup(t);
  const seen = [];
  const panel = new ControlPanel(policy, reservations, async p => {
    seen.push(structuredClone(p));
    p.conversationId = b; p.requestedMode = 'native';
    return { decision: 'change-mode' };
  });
  await assert.rejects(panel.setMode({ conversationId: unknown, mode: 'hybrid', revision: 0 }));
  await assert.rejects(panel.setMode({ conversationId: a, mode: 'hybrid', revision: 0, approved: true }));
  assert.equal(seen.length, 0);
  const enabled = await panel.setMode({ conversationId: a, mode: 'hybrid', revision: 0 });
  assert.equal(enabled.mode, 'hybrid');
  assert.equal(enabled.revision, 1);
  assert.equal(seen[0].conversationId, a); assert.equal(seen[0].cwd, cwd);
  assert.equal(policy.read(b).mode, 'native');
  const r = reservations.reserve({ conversationId: a, revision: 1, cwd });
  const reopened = new ControlPanel(new SessionPolicy(policy.base), reservations, async () => ({ decision: 'change-mode' }));
  const off = await reopened.setMode({ conversationId: a, mode: 'native', revision: 1 });
  assert.equal(off.mode, 'native'); assert.equal(off.revision, 2);
  assert.equal(reservations.read().active[0].id, r.id);
  await assert.rejects(reopened.setMode({ conversationId: a, mode: 'hybrid', revision: 1 }));
});

test('reject denial, malformed replies, cancellation, overlap and revision change while prompting', async t => {
  const { policy, reservations } = setup(t);
  const args = { conversationId: a, mode: 'hybrid', revision: 0 };
  for (const reply of [true, null, { decision: 'view' }, { decision: 'change-mode', extra: true }]) {
    const panel = new ControlPanel(policy, reservations, async () => reply);
    await assert.rejects(panel.setMode(args));
  }
  const ctl = new AbortController();
  const canceled = new ControlPanel(policy, reservations, async () => {
    ctl.abort(); return { decision: 'change-mode' };
  });
  await assert.rejects(canceled.setMode(args, ctl.signal));
  assert.equal(policy.read(a).mode, 'native');
  let release;
  const blocked = new ControlPanel(policy, reservations, () => new Promise(r => { release = r; }));
  const pending = blocked.setMode(args);
  await assert.rejects(blocked.list({}));
  policy.observe(a, '');
  release({ decision: 'change-mode' });
  await assert.rejects(pending);
  assert.equal(policy.read(a).mode, 'native');
  assert.equal(policy.read(a).revision, 1);
  assert.equal(reservations.read().active.length, 0);
});

const fixtureProfile = { model: 'fixture-model', effort: 'fixture-effort' };
const fixtureCatalog = [{ model: fixtureProfile.model, name: 'Fixture', efforts: [fixtureProfile.effort], defaultEffort: fixtureProfile.effort }];
test('staged preference consent, exact catalog match, durable CAS and independent sessions', async t => {
  const { policy, reservations, cwd } = setup(t);
  const args = { conversationId: a, revision: 0, ...fixtureProfile };
  let reads = 0;
  const panel = new ControlPanel(policy, reservations, async p => {
    assert.equal(p.kind, 'panel-model-preference');
    assert.equal(p.conversationId, a); assert.equal(p.cwd, cwd);
    assert.equal(p.requestedModel, fixtureProfile.model);
    assert.equal(p.requestedEffort, fixtureProfile.effort);
    p.requestedModel = 'unapproved'; // presenter cannot mutate the captured pair
    return { decision: 'change-model-preference' };
  }, async () => { reads++; return fixtureCatalog; });
  await assert.rejects(panel.setModelPreference({ ...args, approved: true }));
  await assert.rejects(panel.setModelPreference({ ...args, conversationId: unknown }));
  assert.equal(reads, 0);
  const saved = await panel.setModelPreference(args);
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.modelPreference, fixtureProfile);
  assert.deepEqual(new SessionPolicy(policy.base).read(a).modelPreference, fixtureProfile);
  assert.equal(policy.read(b).modelPreference, undefined);
  await assert.rejects(panel.setModelPreference(args));
  const same = await panel.setModelPreference({ ...args, revision: 1 });
  assert.equal(same.revision, 1);
  assert.equal(policy.read(a).mode, 'native');
  assert.equal(reservations.read().active.length, 0);
  assert.throws(() => policy.setMode(a, 'hybrid', 0), /Stale/);
});
test('staged profile rejects denial, unavailable effort, cancellation and racing revisions', async t => {
  const { policy, reservations } = setup(t);
  const args = { conversationId: a, revision: 0, ...fixtureProfile };
  const consent = async () => ({ decision: 'change-model-preference' });
  const denied = new ControlPanel(policy, reservations, async () => ({ decision: 'view' }), async () => { throw Error('must not read'); });
  await assert.rejects(denied.setModelPreference(args));
  const unavailable = new ControlPanel(policy, reservations, consent, async () => [{ ...fixtureCatalog[0], efforts: ['other'] }]);
  await assert.rejects(unavailable.setModelPreference(args));
  const controller = new AbortController();
  const canceled = new ControlPanel(policy, reservations, consent, async () => { controller.abort(); return fixtureCatalog; });
  await assert.rejects(canceled.setModelPreference(args, controller.signal));
  assert.equal(policy.read(a).modelPreference, undefined);
  let finish;
  const racing = new ControlPanel(policy, reservations, consent, () => new Promise(r => { finish = r; }));
  const pending = racing.setModelPreference(args);
  await new Promise(r => setImmediate(r));
  await assert.rejects(racing.setMode({ conversationId: a, revision: 0, mode: 'hybrid' }));
  policy.setMode(a, 'hybrid', 0);
  finish(fixtureCatalog);
  await assert.rejects(pending);
  assert.equal(policy.read(a).modelPreference, undefined);
  assert.equal(policy.read(a).revision, 1);
});

test('owned thread status requires consent, rejects foreign scope and retains exclusion in native mode', async t => {
  const { policy, reservations, cwd } = setup(t);
  policy.setMode(a, 'hybrid', 0);
  const r = reservations.reserve({conversationId:a,revision:1,cwd});
  reservations.bindThread(r.id,'thread-a');
  reservations.bindTurn(r.id,'thread-a','turn-a');
  policy.setMode(a,'native',1);
  const scope = {conversationId:a,revision:2,threadId:'thread-a'};
  let reads = 0;
  const reader = async input => {
    reads++;
    assert.deepEqual(input,scope);
    return {thread_id:'thread-a',turn_id:'turn-a',status:'unknown',
      agy_reservation_state:'active',agy_recovery_state:'exact_terminal_observed',
      agy_observed_terminal_status:'completed',secret:'not projected'};
  };
  const denied = new ControlPanel(policy,reservations,async()=>({decision:'cancel'}),null,reader);
  await assert.rejects(denied.threadStatus(scope));
  assert.equal(reads,0);
  const panel = new ControlPanel(policy,reservations,async p=>{
    assert.equal(p.kind,'panel-thread-status');
    assert.equal(p.conversationId,a); assert.equal(p.threadId,'thread-a'); assert.equal(p.cwd,cwd);
    return {decision:'view-thread-status'};
  },null,reader);
  await assert.rejects(panel.threadStatus({...scope,conversationId:b,revision:0}));
  await assert.rejects(panel.threadStatus({...scope,revision:1}));
  await assert.rejects(panel.threadStatus({...scope,approved:true}));
  assert.equal(reads,0);
  const report = await panel.threadStatus(scope);
  assert.equal(report.liveStatus,'unknown'); assert.equal(report.observedTerminalStatus,'completed');
  assert.ok(!Object.hasOwn(report,'secret')); assert.equal(reads,1);
  assert.equal(reservations.read().active[0].id,r.id);
});
