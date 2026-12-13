import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { AppServerExitWitness } from '../src/app-server-exit-witness.mjs';

function fixture(t) {
  const calls = [];
  const witness = new AppServerExitWitness({
    bindProcessGeneration: (...a) => calls.push(['bind', ...a]),
    recordProcessExit: (...a) => calls.push(['exit', ...a])
  });
  const spawnChild = () => {
    const p = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
    t.after(() => { if (p.exitCode === null && p.signalCode === null) p.kill(); });
    return p;
  };
  return { calls, witness, spawnChild };
}

test('only actual bound child exit records generation evidence; prune completed reservations', async t => {
  const { calls, witness, spawnChild } = fixture(t), p = spawnChild(), q = spawnChild();
  witness.bind('r1', 't1', p);
  witness.bind('r2', 't2', p);
  witness.bind('r3', 't3', q);
  const [, , , g] = calls[0], [, , , h] = calls[2];
  assert.equal(calls[1][3], g); assert.notEqual(g, h);
  assert.throws(() => witness.bind('r1', 't1', q));
  assert.throws(() => witness.bind('fake', 'thread', { pid: p.pid }));
  witness.prune(id => id !== 'r2');
  const qExit = once(q, 'exit'); q.stdin.end(); await qExit;
  assert.deepEqual(calls.slice(3), [['exit', 'r3', 't3', h]]);
  const pExit = once(p, 'exit'); p.stdin.end();
  assert.equal(calls.length, 4);
  await pExit;
  assert.deepEqual(calls.slice(3), [['exit', 'r3', 't3', h], ['exit', 'r1', 't1', g]]);
  assert.throws(() => witness.bind('late', 'thread', p));
  assert.equal(witness.bindings.size, 0);
});

test('failed durable bind never produces exit evidence', async t => {
  const { calls, witness, spawnChild } = fixture(t), p = spawnChild();
  witness.reservations.bindProcessGeneration = () => { throw Error('disk unavailable'); };
  assert.throws(() => witness.bind('r', 't', p));
  const exited = once(p, 'exit'); p.stdin.end(); await exited;
  assert.deepEqual(calls, []);
});
