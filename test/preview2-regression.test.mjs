import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ControlPanel} from '../src/control-panel.mjs';
import {TaskSessionLinks} from '../src/task-session-links.mjs';

const source = name => readFileSync(new URL('../src/'+name, import.meta.url), 'utf8');

// Contract regression, NOT a desktop visibility test. Windows A/B observation
// supplied by the operator: windowsHide:true hid the actual Win32 HWND.
test('interactive Windows confirmation must not request a hidden window', () => {
  assert.doesNotMatch(source('local-user-prompt.mjs'), /windowsHide:\s*true/);
  assert.match(source('local-user-prompt.mjs'), /windowsHide:\s*false/);
});
test('panel confirmation forwards cancellation to the actual presenter', async () => {
  const controller = new AbortController(); let seen;
  const panel = new ControlPanel({list:()=>[]},{read:()=>({owners:[],active:[]})},
    async (_prompt,signal)=>{seen=signal;controller.abort();return {decision:'view'}});
  await assert.rejects(panel.list({},controller.signal));
  assert.equal(seen,controller.signal);
});
test('task confirmation shares the request cancellation signal', () => {
  assert.match(source('task-session-links.mjs'), /this\.presenter\(structuredClone\(prompt\),\s*signal\)/);
});
