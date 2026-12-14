#!/usr/bin/env node
// Offline restart-specific AppServer fixture. Independent fake persisted
// history, never reads the plugin reservation store, never invokes Codex.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import readline from 'node:readline';

assert.equal(process.argv[2], 'app-server');
const file = process.env.AGY_FIXTURE_HISTORY, trace = process.env.AGY_FIXTURE_TRACE;
assert.ok(file && trace);
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = state => fs.writeFileSync(file, JSON.stringify(state));
const send = message => process.stdout.write(JSON.stringify(message) + '\n');
const handlers = {
  initialize: () => ({ userAgent: 'restart-fixture', codexHome: '/tmp', platformFamily: 'unix', platformOs: 'linux' }),
  'model/list': p => {
    assert.deepEqual(p, { includeHidden: false, limit: 50 });
    return { data: [{ id: 'fixture-catalog-id', model: 'fixture-model', displayName: 'Fixture',
      supportedReasoningEfforts: [{ reasoningEffort: 'medium' }] }], nextCursor: null };
  },
  'thread/resume': p => {
    const { thread, turn } = read();
    assert.equal(turn.status, 'completed');
    assert.equal(p.threadId, thread.id);
    assert.equal(p.cwd, thread.cwd);
    assert.equal(p.model, 'fixture-model');
    assert.equal(p.config.model, 'fixture-model');
    assert.equal(p.config.model_reasoning_effort, 'medium');
    return { thread, cwd: thread.cwd, model: p.model, reasoningEffort: 'medium',
      sandbox: p.sandbox ?? 'workspace-write', approvalPolicy: p.approvalPolicy ?? 'on-request' };
  },
  'thread/start': p => {
    assert.ok(!fs.existsSync(file));
    const thread = { id: 'restart-thread-' + process.pid, cwd: p.cwd, status: { type: 'notLoaded' } };
    write({ thread, turn: null });
    return { thread: { id: thread.id }, cwd: p.cwd, model: 'fixture-model', sandbox: p.sandbox, approvalPolicy: p.approvalPolicy };
  },
  'turn/start': p => {
    const state = read();
    assert.equal(p.threadId, state.thread.id);
    assert.equal(p.cwd, state.thread.cwd);
    if (state.turn !== null) {
      assert.equal(state.turn.status, 'completed');
      assert.equal(p.model, 'fixture-model');
      assert.equal(p.effort, 'medium');
    }
    const turn = { id: 'restart-turn-' + process.pid + (state.turn ? '-resumed' : ''), status: 'completed', items: [] };
    write({ ...state, turn });
    // Simulate a lost terminal notification: the independent stored history
    // has completed, but the bridge only receives the start acknowledgement.
    return { turn: { ...turn, status: 'inProgress' } };
  },
  'thread/read': p => {
    const { thread } = read();
    assert.deepEqual(p, { threadId: thread.id, includeTurns: false });
    return { thread: { ...thread, preview: 'PRIVATE_FIXTURE_METADATA' } };
  },
  'thread/turns/list': p => {
    const { thread, turn } = read();
    assert.deepEqual(p, { threadId: thread.id, limit: 1, sortDirection: 'desc', itemsView: 'notLoaded' });
    return { data: turn ? [turn] : [], nextCursor: null, backwardsCursor: null };
  }
};
// Test-only externally triggered clean child exit, after the parent has
// observed the turn acknowledgement. No process IDs, kill calls or real model.
const exitMarker = process.env.AGY_FIXTURE_EXIT_MARKER;
if (exitMarker) {
  const timer = setInterval(() => {
    if (fs.existsSync(exitMarker)) {
      fs.unlinkSync(exitMarker); // one-shot: the next AppServer must stay alive
      process.exit(0);
    }
  }, 25);
  timer.unref();
}
const lines = readline.createInterface({ input: process.stdin });
for await (const line of lines) {
  const request = JSON.parse(line);
  if (request.id === undefined) continue;
  fs.appendFileSync(trace, request.method + '\n');
  try {
    assert.ok(Object.hasOwn(handlers, request.method), 'unexpected fixture method');
    send({ id: request.id, result: handlers[request.method](request.params) });
  } catch {
    send({ id: request.id, error: { code: -32602, message: 'fixture rejected RPC' } });
  }
}
