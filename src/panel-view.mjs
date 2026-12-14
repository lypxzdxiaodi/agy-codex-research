import { App } from '@modelcontextprotocol/ext-apps';
const app = new App({ name: 'AGY Research Control', version: '0.2.0' });
const el = id => document.getElementById(id);
const refresh = el('refresh'), select = el('sessions'), native = el('native'), hybrid = el('hybrid'), notice = el('notice'), details = el('details');
const models = el('models'), catalog = el('catalog');
const governanceOn = el('governance-on'), governanceOff = el('governance-off');
const model = el('model'), effort = el('effort'), save = el('save-model');
const thread = el('owned-thread'), readStatus = el('read-status'), threadStatus = el('thread-status');
let connected = false, busy = false, sessions = [], options = [];
const chosenModel = () => options.find(m => m.model === model.value);
const chosen = () => sessions.find(s => s.conversationId === select.value);
function render() {
  const s = chosen();
  refresh.disabled = !connected || busy;
  models.disabled = !connected || busy;
  select.disabled = !connected || busy || !sessions.length;
  const m = chosenModel();
  thread.disabled = !connected || busy || !s || !s.ownedThreadIds.length;
  readStatus.disabled = !connected || busy || !s || !s.ownedThreadIds.includes(thread.value);
  model.disabled = !connected || busy || !s || !options.length;
  effort.disabled = !connected || busy || !s || !m || !m.efforts.length;
  save.disabled = !connected || busy || !s || !m || !m.efforts.includes(effort.value);
  native.disabled = !connected || busy || !s || s.mode === 'native';
  hybrid.disabled = !connected || busy || !s || s.mode === 'hybrid';
  governanceOn.disabled = !connected || busy || !s || !s.cwd || s.governanceEnabled !== false;
  governanceOff.disabled = !connected || busy || !s || s.governanceEnabled !== true;
  details.textContent = s ? [
    'Conversation: ' + s.conversationId, 'Workspace: ' + (s.cwd ?? '(none)'),
    'Mode: ' + s.mode, 'Revision: ' + s.revision,
    'Task governance: ' + (s.governanceEnabled === true ? 'enabled' : 'disabled'),
    'Codex profile: ' + (s.modelPreference ? s.modelPreference.model + ' / ' + s.modelPreference.effort : '(unset — new Codex work is blocked)'),
    'Owned threads: ' + (s.ownedThreadIds.join(', ') || '(none)'),
    'Reservation: ' + (s.reservation?.state ?? 'none')
  ].join('\n') : 'No conversation selected.';
}
function fill() {
  select.replaceChildren(new Option('Choose a conversation', ''));
  for (const s of sessions) select.append(new Option(s.conversationId + ' | ' + (s.cwd ?? '(no workspace)') + ' | ' + s.mode, s.conversationId));
  select.value = ''; fillThreads(); fillModels(); render();
}
function fillThreads() {
  thread.replaceChildren(new Option('Choose a thread', ''));
  for (const id of chosen()?.ownedThreadIds ?? []) thread.append(new Option(id, id));
  thread.value = ''; threadStatus.textContent = ''; render();
}
function fillEfforts() {
  effort.replaceChildren(new Option('Choose an effort', ''));
  for (const e of chosenModel()?.efforts ?? []) effort.append(new Option(e, e));
  effort.value = ''; render();
}
function fillModels() {
  model.replaceChildren(new Option('Choose a model', ''));
  for (const m of options) if (m.efforts.length) model.append(new Option(m.name + ' (' + m.model + ')', m.model));
  model.value = ''; fillEfforts();
}
function clearSnapshots() {
  sessions = []; options = []; catalog.textContent = ''; fill();
}
async function request(name, args) {
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError || !result.structuredContent) throw Error('Request denied or unavailable.');
  return result.structuredContent;
}
async function act(fn) {
  if (!connected || busy) return;
  busy = true; notice.textContent = 'Waiting for local user confirmation…'; render();
  try { await fn(); }
  catch { clearSnapshots(); notice.textContent = 'Request denied, stale or unavailable. Show conversations again before retrying.'; }
  finally { busy = false; render(); }
}
refresh.addEventListener('click', () => act(async () => {
  const data = await request('panel_list', {});
  if (!Array.isArray(data.conversations) || data.selection !== null) throw Error('Unexpected response');
  sessions = data.conversations; options = []; catalog.textContent = ''; fill();
  notice.textContent = sessions.length ? 'Choose the exact conversation. Nothing has been changed.' : 'No observed conversations. Use the conversation once so the host hook can observe it.';
}));
models.addEventListener('click', () => act(async () => {
  options = []; catalog.textContent = ''; fillModels();
  const data = await request('panel_models', {});
  if (!Array.isArray(data.models)) throw Error('Unexpected catalog');
  catalog.textContent = data.models.map(m => m.name + ' (' + m.model + ') | efforts: ' +
    (m.efforts.join(', ') || '(none listed)') + ' | suggested: ' + (m.defaultEffort ?? '(none)')).join('\n') || 'No visible models returned.';
  options = data.models; fillModels();
  notice.textContent = 'Catalog loaded. Explicitly select a model and effort, then save with local confirmation. Nothing has changed.';
}));
select.addEventListener('change', () => { fillThreads(); fillModels(); });
thread.addEventListener('change', () => { threadStatus.textContent = ''; render(); });
readStatus.addEventListener('click', () => {
  const s = chosen(), id = thread.value;
  if (!s || !s.ownedThreadIds.includes(id)) return;
  return act(async () => {
    threadStatus.textContent = '';
    const result = await request('panel_thread_status', { conversationId: s.conversationId, revision: s.revision, threadId: id });
    if (result.conversationId !== s.conversationId || result.revision !== s.revision || result.threadId !== id || result.liveStatus !== 'unknown') throw Error('Unexpected response');
    threadStatus.textContent = [
      'Advisory stored observation (not live process status)',
      'Thread: ' + id, 'Turn: ' + (result.turnId ?? '(none)'),
      'Reservation: ' + result.reservationState, 'Observation: ' + result.observation,
      'Observed terminal result: ' + (result.observedTerminalStatus ?? '(not established)'),
      'No work was resumed or released.'
    ].join('\n');
    notice.textContent = 'Stored status inspected. Refresh the list for a new reservation snapshot.';
  });
});
model.addEventListener('change', fillEfforts);
effort.addEventListener('change', render);
save.addEventListener('click', () => {
  const s = chosen(), m = chosenModel(), e = effort.value;
  if (!s || !m || !m.efforts.includes(e)) return;
  const args = { conversationId: s.conversationId, revision: s.revision, model: m.model, effort: e };
  return act(async () => {
    const changed = await request('panel_set_model', args);
    if (changed.conversationId !== args.conversationId || changed.modelPreference?.model !== args.model ||
        changed.modelPreference?.effort !== args.effort) throw Error('Unexpected response');
    clearSnapshots();
    notice.textContent = 'Exact model and effort saved for ' + changed.conversationId + '. Show conversations again before further changes.';
  });
});
function change(mode) {
  const s = chosen();
  if (!s) return;
  return act(async () => {
    const changed = await request('panel_set_mode', { conversationId: s.conversationId, revision: s.revision, mode });
    if (changed.conversationId !== s.conversationId || changed.mode !== mode) throw Error('Unexpected response');
    Object.assign(s, changed);
    // The reservation label is only an earlier snapshot. Require another read.
    clearSnapshots();
    notice.textContent = 'Mode saved for ' + changed.conversationId + '. Show conversations again to inspect current state.';
  });
}
function changeGovernance(enabled) {
  const s = chosen();
  if (!s || s.governanceEnabled === enabled) return;
  return act(async () => {
    const changed = await request('panel_set_governance', { conversationId: s.conversationId, policyRevision: s.revision, enabled });
    if (changed.conversationId !== s.conversationId || changed.enabled !== enabled || changed.mode !== s.mode) throw Error('Unexpected response');
    clearSnapshots();
    notice.textContent = 'Task governance setting saved. Collaboration mode and existing work are unchanged. Show conversations again.';
  });
}
governanceOn.addEventListener('click', () => changeGovernance(true));
governanceOff.addEventListener('click', () => changeGovernance(false));
native.addEventListener('click', () => change('native'));
hybrid.addEventListener('click', () => change('hybrid'));
render();
app.connect().then(() => { connected = true; notice.textContent = 'Ready. Show observed conversations to choose one explicitly.'; render(); })
  .catch(() => { notice.textContent = 'Antigravity MCP Apps connection unavailable.'; });
