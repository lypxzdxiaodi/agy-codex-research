import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { userPrompt, userResponse, recoveryPrompt, recoveryResponse, windowsUserPresenter } from '../src/local-user-prompt.mjs';
const command = 'item/commandExecution/requestApproval', question = 'item/tool/requestUserInput';
const record = (method, params) => ({ method, params, threadId: 'thread', agyScope: { conversationId: 'session', turnId: 'turn' } });
test('one-shot command request preserves exact context and rejects broader authority', () => {
  const p = { command: 'printf "hello"', cwd: '/project', itemId: 'item', threadId: 'thread', turnId: 'turn' };
  const request = userPrompt(record(command, p), 'request');
  assert.deepEqual(request.request, p); assert.notEqual(request.request, p);
  assert.deepEqual(userResponse(request, { decision: 'accept' }), { decision: 'accept' });
  for (const decision of ['acceptForSession', 'cancel', 'decline']) assert.throws(() => userResponse(request, { decision }));
  assert.throws(() => userResponse(request, { decision: 'accept', answers: {} }));
  for (const patch of [{ command: '' }, { cwd: null }, { networkApprovalContext: {} }, { additionalPermissions: {} }, { proposedExecpolicyAmendment: [] }, { availableDecisions: ['cancel'] }])
    assert.throws(() => userPrompt(record(command, { ...p, ...patch }), 'request'));
  assert.throws(() => userPrompt(record('item/fileChange/requestApproval', p), 'request'));
  assert.throws(() => userPrompt(record('item/permissions/requestApproval', p), 'request'));
});
test('question answers require exact user-filled IDs and offered options unless free text is permitted', () => {
  const questions = [{ id: 'choice', question: 'Pick one', options: [{ label: 'red' }, { label: 'blue' }] }, { id: 'note', question: 'Your note', isOther: true }];
  const p = userPrompt(record(question, { questions }), 'request');
  const answers = { choice: 'blue', note: 'my own answer' };
  assert.deepEqual(userResponse(p, { answers }), { answers });
  for (const a of [{ choice: 'blue' }, { ...answers, choice: 'green' }, { ...answers, note: '' }, { ...answers, extra: 'x' }, { ...answers, choice: ['blue'] }])
    assert.throws(() => userResponse(p, { answers: a }));
  assert.throws(() => userPrompt(record(question, { questions: [questions[0], questions[0]] }), 'request'));
  assert.throws(() => userPrompt(record(question, { questions: [{ id: '__proto__', question: 'x', isOther: true }] }), 'request'));
  assert.throws(() => userPrompt(record(question, { questions: [{ ...questions[0], isSecret: true }] }), 'request'));
});
test('non-Windows desktop presenter fails closed without launching anything', { skip: process.platform === 'win32' }, async () => {
  await assert.rejects(windowsUserPresenter({ kind: 'command' }));
});

test('recovery confirmation shows exact scope and requires a distinct release decision', () => {
  const uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const cwd = path.resolve('fixture');
  const scope = { conversationId: uuid, reservationId: uuid, generation: uuid,
    threadId: 'thread', turnId: 'turn', workspace: { root: cwd, cwd, commonDir: null },
    status: 'completed', requiresExternalWritersStopped: true };
  assert.deepEqual(recoveryPrompt(scope), { ...scope, kind: 'recovery' });
  assert.notEqual(recoveryPrompt(scope).workspace, scope.workspace);
  for (const patch of [{ generation: 'pid' }, { turnId: '' }, { status: 'inProgress' },
    { requiresExternalWritersStopped: false }, { workspace: { root: 'relative', cwd, commonDir: null } }])
    assert.throws(() => recoveryPrompt({ ...scope, ...patch }));
  assert.equal(recoveryResponse({ decision: 'release' }), true);
  for (const result of [true, null, { decision: 'accept' }, { decision: 'cancel' },
    { decision: 'release', extra: true }]) assert.throws(() => recoveryResponse(result));
});
