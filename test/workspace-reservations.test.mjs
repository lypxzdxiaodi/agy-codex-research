import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SessionPolicy } from '../src/session-policy.mjs';
import { WorkspaceReservations } from '../src/workspace-reservations.mjs';
import { DispatchLifecycle } from '../src/dispatch-lifecycle.mjs';
import { StoredThreadRecovery } from '../src/stored-thread-recovery.mjs';
import {RestartPanel,restartNote} from '../src/restart-state.mjs';
import {randomUUID} from 'node:crypto';
import { authorizeHook, authorizeBridgeRequest } from '../src/dispatch-boundary.mjs';
const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
function setup(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-reservations-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const cwd = path.join(base, 'project'), sibling = path.join(base, 'other');
  fs.mkdirSync(cwd); fs.mkdirSync(sibling);
  const p = new SessionPolicy(path.join(base, 'state'));
  for (const id of [a, b]) { p.observe(id, cwd); p.setMode(id, 'hybrid', 0); }
  return { p, cwd, sibling, r: new WorkspaceReservations(p) };
}
const input = (conversationId, cwd, revision = 1) => ({ conversationId, cwd, revision });

test('restart with two dead processes, exact terminal, one-use panel decision and no duplicate wake',async t=>{
  const {p,cwd,r}=setup(t);
  // Stable unavailable IDs. Windows quickly reuses short-lived subprocess IDs during parallel tests.
  const pair={bridge:2147483646,server:2147483647};
  const id=r.reserve(input(a,cwd)).id;
  r.bindThread(id,'thread');r.bindProcessGeneration(id,'thread',randomUUID(),pair);r.bindTurn(id,'thread','turn');
  const key=randomUUID();
  r.transaction(s=>{
    s.active[0].relayKey=key;
    s.relays={[a]:{key,steps:[{id,notice:'running',armed:true}]}};
  });
  p.mutate(a,s=>({...s,delivery:'auto',automation:{key}}));
  let status='interrupted';
  const check=new RestartPanel(p,r,async()=>({thread_id:'thread',turn_id:'turn',
    agy_recovery_state:'exact_terminal_observed',agy_observed_terminal_status:status}));
  const inspect=(ticket,valid=()=>true)=>check.check({view:'view',conversationId:a,ticket},valid);
  assert.equal((await check.check({view:'b',conversationId:b},()=>true)).state,'other');
  assert.match(restartNote(r.read(),p.read(a)).text,/reserved/);
  const first=await inspect();assert.equal(first.state,'ready');
  status='completed';await assert.rejects(inspect(first.ticket));await assert.rejects(inspect(first.ticket));
  await assert.rejects(inspect((await inspect()).ticket,()=>false));
  const stale=await inspect();p.setMode(a,'native',1);
  await assert.rejects(inspect(stale.ticket));assert.equal(r.read().active.length,1);
  status='interrupted';
  const ticket=(await inspect()).ticket;
  assert.equal((await inspect(ticket)).state,'settled');
  assert.equal(r.read().relays[a].steps[0].notice,'uncertain');
  assert.notEqual(p.read(a).delivery,'auto');
  assert.match(restartNote(r.read(),p.read(a)).text,/cleared/);
  await assert.rejects(inspect(ticket));
  assert.equal(r.owned(a,'thread').active,null);
  assert.ok(r.reserve(input(b,cwd)));
});

test('unbound, legacy and live process records never yield panel settlement capability',async t=>{
  const {p,cwd,r}=setup(t);
  const id=r.reserve(input(a,cwd)).id;
  const panel=new RestartPanel(p,r,()=>assert.fail('No RPC'));
  const read=()=>panel.check({conversationId:a,view:'v'},()=>true);
  assert.deepEqual(await read(),{state:'unbound'});
  r.bindThread(id,'thread');r.bindProcessGeneration(id,'thread',randomUUID());r.bindTurn(id,'thread','turn');
  assert.deepEqual(await read(),{state:'legacy'});
  r.transaction(s=>{s.active[0].offlineStop={reservation:id,thread:'thread',turn:'turn',
    generation:s.active[0].processWitness.generation,conversation:b}});
  assert.deepEqual(await read(),{state:'legacy'});
  r.transaction(s=>{s.active[0].offlineStop.conversation=a});
  const verified=new RestartPanel(p,r,async()=>({thread_id:'thread',turn_id:'turn',
    agy_recovery_state:'exact_terminal_observed',agy_observed_terminal_status:'interrupted'}));
  assert.equal((await verified.check({conversationId:a,view:'v'},()=>true)).state,'ready');
  r.transaction(s=>{s.active[0].originProcesses={bridge:process.pid,server:1}});
  assert.deepEqual(await read(),{state:'live'});
  assert.equal(r.read().active.length,1);
});

test('reservation survives restart and mode changes; only matching terminal turn releases', t => {
  const { p, cwd, r } = setup(t), first = r.reserve(input(a, cwd));
  const q = new WorkspaceReservations(new SessionPolicy(p.base));
  assert.throws(() => q.reserve(input(b, cwd)));
  assert.throws(() => q.reserve(input(a, cwd)));
  assert.throws(() => q.settle(first.id, null, null, 'completed'));
  q.bindThread(first.id, 'thread-a');
  q.bindTurn(first.id, 'thread-a', 'turn-a');
  q.markUncertain(first.id);
  p.setMode(a, 'native', 1);
  assert.equal(q.owned(a, 'thread-a').active.uncertain, true);
  assert.throws(() => q.owned(b, 'thread-a'));
  assert.throws(() => q.reserve(input(b, cwd)));
  for (const [thread, turn, status] of [['thread-a','wrong','completed'], ['wrong','turn-a','completed'], ['thread-a','turn-a','inProgress']])
    assert.throws(() => q.settle(first.id, thread, turn, status));
  q.settle(first.id, 'thread-a', 'turn-a', 'completed');
  assert.equal(q.owned(a, 'thread-a').active, null);
  assert.throws(() => q.reserve({ ...input(b, cwd), threadId: 'thread-a' }));
  assert.throws(() => q.reserve({ ...input(a, cwd, 2), threadId: 'thread-a' }));
  p.setMode(a, 'hybrid', 2);
  assert.throws(() => q.reserve({ ...input(a, cwd), threadId: 'thread-a' }));
  const next = q.reserve({ conversationId: a, revision: 3, threadId: 'thread-a' });
  assert.equal(next.threadId, 'thread-a'); assert.notEqual(next.id, first.id);
  assert.throws(() => q.settle(first.id, 'thread-a', 'turn-a', 'completed'));
});

test('uncertainty without thread or turn never releases, unrelated workspace can proceed', t => {
  const { p, cwd, sibling, r } = setup(t), first = r.reserve(input(a, cwd));
  r.markUncertain(first.id);
  p.observe(b, sibling);
  assert.equal(p.read(b).revision, 2);
  assert.throws(() => r.reserve(input(b, sibling, 1)));
  const second = r.reserve(input(b, sibling, 2));
  r.bindThread(first.id, 'one');
  assert.throws(() => r.bindThread(second.id, 'one'));
  r.bindThread(second.id, 'two');
  assert.throws(() => r.bindTurn(second.id, 'one', 'turn'));
  assert.throws(() => r.settle(first.id, 'one', 'unknown', 'failed'));
  r.bindTurn(second.id, 'two', 'turn');
  r.settle(second.id, 'two', 'turn', 'interrupted');
  assert.equal(r.owned(a, 'one').active.uncertain, true);
  p.observe(b, cwd);
  assert.equal(p.read(b).revision, 3);
  assert.throws(() => r.reserve(input(b, cwd, 3)));
  assert.throws(() => r.reserve({ ...input(b, cwd, 3), threadId: 'two' }));
});

test('global lock, corrupt records and unobserved or stale policy deny admission', t => {
  const { p, cwd, r } = setup(t);
  assert.throws(() => r.reserve(input('cccccccc-cccc-4ccc-8ccc-cccccccccccc', cwd)));
  assert.throws(() => r.reserve(input(a, cwd, 0)));
  fs.writeFileSync(r.lock, '', { flag: 'wx' });
  assert.throws(() => r.reserve(input(a, cwd)));
  fs.unlinkSync(r.lock);
  fs.writeFileSync(r.file, '{"version":1,"owners":[],"active":[{}]}');
  assert.throws(() => r.reserve(input(a, cwd)));
  assert.equal(fs.readFileSync(r.file, 'utf8'), '{"version":1,"owners":[],"active":[{}]}');
  fs.unlinkSync(r.file);
  assert.throws(() => r.reserve(input(a, path.dirname(cwd))));
  assert.ok(r.reserve(input(a, cwd)).id);
});

test('concurrent independent processes cannot both reserve the same workspace', async t => {
  const { p, cwd, r } = setup(t);
  const script = `import {SessionPolicy} from ${JSON.stringify(new URL('../src/session-policy.mjs', import.meta.url).href)};
import {WorkspaceReservations} from ${JSON.stringify(new URL('../src/workspace-reservations.mjs', import.meta.url).href)};
const [base,id,cwd]=process.argv.slice(1); try {new WorkspaceReservations(new SessionPolicy(base)).reserve({conversationId:id,cwd,revision:1}); console.log('reserved')} catch {console.log('denied')}`;
  const run = promisify(execFile);
  const results = await Promise.all([a,b].map(id => run(process.execPath, ['--input-type=module','-e',script,p.base,id,cwd])));
  assert.deepEqual(results.map(x => x.stdout.trim()).sort(), ['denied','reserved']);
  assert.equal(r.read().active.length, 1);
});

test('linked worktrees share exclusion across independent observed sessions', t => {
  const { p, cwd, sibling, r } = setup(t);
  fs.rmdirSync(sibling);
  const git = (...args) => { const x = spawnSync('git', ['-C', cwd, ...args], {encoding:'utf8',windowsHide:true}); assert.equal(x.status, 0, x.stderr); };
  git('init','-q'); git('-c','user.name=fixture','-c','user.email=fixture@example.invalid','commit','--allow-empty','-qm','fixture');
  git('worktree','add','--detach',sibling,'HEAD'); p.observe(b, sibling);
  r.reserve(input(a,cwd));
  assert.equal(p.read(b).revision, 2);
  assert.throws(() => r.reserve(input(b,sibling,2)));
});

test('consumed revision survives boundary and rejects mode cycling before actual reservation', t => {
  const { p, cwd, r } = setup(t), c = new DispatchLifecycle(r);
  const authorize = callId => {
    const args = { cwd, prompt: 'fixture' };
    const hook = authorizeHook(p, { hookEventName: 'PreToolUse', conversationId: a, cwd,
      toolCall: { id: callId, name: 'mcp_codex_bridge_codex_run', args } }, 1000);
    assert.equal(hook.decision, 'allow');
    return authorizeBridgeRequest(p, { jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'codex_run', arguments: { ...args, ...hook.overwrite } } }, 1001);
  };
  const stale = authorize('first');
  p.setMode(a, 'native', 1); p.setMode(a, 'hybrid', 2);
  assert.throws(() => c.admitStart(stale));
  assert.equal(r.read().active.length, 0);
  const workspaceStale = authorize('second');
  assert.equal(workspaceStale.revision, 3);
  p.observe(a, '');
  assert.throws(() => c.admitStart(workspaceStale));
  p.observe(a, cwd);
  assert.throws(() => c.admitStart(workspaceStale));
  assert.equal(r.read().active.length, 0);
  const fresh = authorize('third');
  assert.equal(fresh.revision, 5);
  const admitted = c.admitStart(fresh);
  assert.equal(admitted.message.params.arguments.cwd, cwd);
  c.threadResponse(admitted.reservationId, { thread: { id: 'thread' } });
  c.beforeTurn(admitted.reservationId);
  p.setMode(a, 'native', 5);
  c.notification('turn/completed', { threadId: 'thread', turn: { id: 'turn', status: 'completed' } });
  assert.equal(r.read().active.length, 1);
  c.turnResponse(admitted.reservationId, { turn: { id: 'turn' } });
  assert.equal(r.owned(a, 'thread').active, null);
});

test('stored recovery reads only exact owned metadata after restart and never releases exclusion', async t => {
  const { p, cwd, r } = setup(t), first = r.reserve(input(a, cwd));
  r.bindThread(first.id, 'thread-a'); r.bindTurn(first.id, 'thread-a', 'turn-a'); r.markUncertain(first.id);
  p.setMode(a, 'native', 1);
  const q = new WorkspaceReservations(new SessionPolicy(p.base)), calls = [];
  let thread = { id: 'thread-a', cwd, status: { type: 'notLoaded' }, hidden: 'private history' };
  let data = [{ id: 'turn-a', status: 'completed', items: ['private history'] }];
  const recovery = new StoredThreadRecovery(q.policy, q, async (method, params) => {
    calls.push([method, params]);
    return method === 'thread/read' ? { thread } : { data };
  });
  const args = { conversationId: a, revision: 2, threadId: 'thread-a' };
  await assert.rejects(recovery.inspect({ ...args, conversationId: b, revision: 1 }));
  await assert.rejects(recovery.inspect({ ...args, revision: 1 }));
  assert.equal(calls.length, 0);
  const report = await recovery.inspect(args);
  assert.equal(report.agy_recovery_state, 'exact_terminal_observed');
  assert.equal(report.agy_observed_terminal_status, 'completed');
  assert.equal(report.agy_reservation_state, 'uncertain');
  assert.ok(!JSON.stringify(report).includes('private history'));
  assert.equal(q.read().active[0].id, first.id);
  assert.throws(() => q.reserve(input(b, cwd)));
  thread = { ...thread, cwd: '/foreign' };
  await assert.rejects(recovery.inspect(args));
  thread = { ...thread, cwd, status: { type: 'active' } };
  assert.equal((await recovery.inspect(args)).agy_recovery_state, 'runtime_not_idle');
  thread = { ...thread, status: { type: 'idle' } };
  data = [{ id: 'newer-turn', status: 'completed' }];
  assert.equal((await recovery.inspect(args)).agy_recovery_state, 'exact_turn_not_observed');
  data = [{ id: 'turn-a', status: 'inProgress' }];
  assert.equal((await recovery.inspect(args)).agy_recovery_state, 'terminal_not_observed');
  const stale = new StoredThreadRecovery(q.policy, q, async () => {
    p.setMode(a, 'hybrid', 2);
    return { thread };
  });
  await assert.rejects(stale.inspect(args));
  assert.equal(q.read().active[0].id, first.id);
});

test('process generation evidence is exact, durable and never itself releases exclusion', t => {
  const { p, cwd, r } = setup(t), first = r.reserve(input(a, cwd));
  const g = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const other = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  assert.throws(() => r.bindProcessGeneration(first.id, 'thread-a', g));
  r.bindThread(first.id, 'thread-a');
  assert.throws(() => r.bindProcessGeneration(first.id, 'foreign', g));
  r.bindProcessGeneration(first.id, 'thread-a', g);
  assert.throws(() => r.bindProcessGeneration(first.id, 'thread-a', other));
  r.bindTurn(first.id, 'thread-a', 'turn-a');
  const q = new WorkspaceReservations(new SessionPolicy(p.base));
  assert.deepEqual(q.read().active[0].processWitness, { generation: g, exited: false });
  assert.throws(() => r.recordProcessExit(first.id, 'foreign', g));
  assert.throws(() => r.recordProcessExit(first.id, 'thread-a', other));
  r.recordProcessExit(first.id, 'thread-a', g);
  assert.throws(() => r.recordProcessExit(first.id, 'thread-a', g));
  assert.deepEqual(q.read().active[0].processWitness, { generation: g, exited: true });
  assert.equal(q.read().active[0].uncertain, true);
  assert.throws(() => q.reserve(input(b, cwd)));
});

test('explicit recovery requires witnessed exit, trusted consent, fresh exact history and CAS', async t => {
  const { p, cwd, r } = setup(t), first = r.reserve(input(a, cwd));
  const g = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  r.bindThread(first.id, 'thread-a');
  r.bindProcessGeneration(first.id, 'thread-a', g);
  r.bindTurn(first.id, 'thread-a', 'turn-a');
  r.markUncertain(first.id);
  p.setMode(a, 'native', 1);
  const q = new WorkspaceReservations(new SessionPolicy(p.base));
  const args = { conversationId: a, revision: 2, threadId: 'thread-a' };
  let latest = { id: 'turn-a', status: 'completed' };
  let calls = [], prompts = [], confirm = async () => true;
  const call = async method => {
    calls.push(method);
    return method === 'thread/read' ?
      { thread: { id: 'thread-a', cwd, status: { type: 'notLoaded' } } } : { data: [latest] };
  };
  const c = new StoredThreadRecovery(q.policy, q, call, {
    confirmRecovery: async scope => { prompts.push(scope); return confirm(scope); }
  });
  await assert.rejects(new StoredThreadRecovery(q.policy, q, call).settle(args));
  await assert.rejects(c.settle({ ...args, conversationId: b, revision: 1 }));
  assert.equal(calls.length, 0);
  await assert.rejects(c.settle(args)); // no actual exit yet
  assert.equal(prompts.length, 0);
  q.recordProcessExit(first.id, 'thread-a', g);
  confirm = async () => false;
  await assert.rejects(c.settle(args));
  assert.equal(q.read().active.length, 1);
  confirm = async () => { latest = { id: 'different', status: 'completed' }; return true; };
  await assert.rejects(c.settle(args));
  assert.equal(q.read().active.length, 1);
  latest = { id: 'turn-a', status: 'completed' };
  confirm = async () => { p.setMode(a, 'hybrid', 2); p.setMode(a, 'native', 3); return true; };
  await assert.rejects(c.settle(args));
  assert.equal(q.read().active.length, 1);
  const current = { ...args, revision: 4 };
  const snap = q.owned(a, 'thread-a');
  const forged = structuredClone(snap); forged.active.id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  assert.throws(() => q.settleRecovered({ ...current, snapshot: forged, status: 'completed' }));
  assert.throws(() => q.settleRecovered({ ...args, snapshot: snap, status: 'completed' }));
  assert.throws(() => q.reserve(input(b, cwd)));
  confirm = async scope => {
    assert.equal(scope.generation, g);
    assert.equal(scope.reservationId, first.id);
    assert.equal(scope.workspace.cwd, cwd);
    assert.equal(scope.requiresExternalWritersStopped, true);
    await assert.rejects(c.settle(current)); // only one confirmation in this coordinator
    scope.reservationId = 'untrusted mutation'; // copy cannot alter actual CAS
    return true;
  };
  calls = [];
  const result = await c.settle(current);
  assert.deepEqual(calls, ['thread/read', 'thread/turns/list', 'thread/read', 'thread/turns/list']);
  assert.equal(result.agy_recovery_state, 'explicitly_settled');
  assert.equal(q.owned(a, 'thread-a').active, null);
  assert.throws(() => q.settleRecovered({ ...current, snapshot: snap, status: 'completed' }));
  assert.ok(q.reserve(input(b, cwd)).id);
  await assert.rejects(c.settle(current)); // no replay against another reservation
});
