import { App } from '@modelcontextprotocol/ext-apps';
const app = new App({ name: 'AGY Research Control', version: '0.2.0' });
const el = id => document.getElementById(id);
const refresh = el('refresh'), select = el('sessions'), native = el('native'), hybrid = el('hybrid'), notice = el('notice'), details = el('details');
const models = el('models'), catalog = el('catalog');
let connected = false, busy = false, sessions = [];
const chosen = () => sessions.find(s => s.conversationId === select.value);
function render() {
  const s = chosen();
  refresh.disabled = !connected || busy;
  models.disabled = !connected || busy;
  select.disabled = !connected || busy || !sessions.length;
  native.disabled = !connected || busy || !s || s.mode === 'native';
  hybrid.disabled = !connected || busy || !s || s.mode === 'hybrid';
  details.textContent = s ? [
    'Conversation: ' + s.conversationId, 'Workspace: ' + (s.cwd ?? '(none)'),
    'Mode: ' + s.mode, 'Revision: ' + s.revision,
    'Owned threads: ' + (s.ownedThreadIds.join(', ') || '(none)'),
    'Reservation: ' + (s.reservation?.state ?? 'none')
  ].join('\n') : 'No conversation selected.';
}
function fill() {
  select.replaceChildren(new Option('Choose a conversation', ''));
  for (const s of sessions) select.append(new Option(s.conversationId + ' | ' + (s.cwd ?? '(no workspace)') + ' | ' + s.mode, s.conversationId));
  select.value = ''; render();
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
  catch { sessions = []; fill(); notice.textContent = 'Request denied, stale or unavailable. Show conversations again before retrying.'; }
  finally { busy = false; render(); }
}
refresh.addEventListener('click', () => act(async () => {
  const data = await request('panel_list', {});
  if (!Array.isArray(data.conversations) || data.selection !== null) throw Error('Unexpected response');
  sessions = data.conversations; fill();
  notice.textContent = sessions.length ? 'Choose the exact conversation. Nothing has been changed.' : 'No observed conversations. Use the conversation once so the host hook can observe it.';
}));
models.addEventListener('click', () => act(async () => {
  catalog.textContent = '';
  const data = await request('panel_models', {});
  if (!Array.isArray(data.models)) throw Error('Unexpected catalog');
  catalog.textContent = data.models.map(m => m.name + ' (' + m.model + ') | efforts: ' +
    (m.efforts.join(', ') || '(none listed)') + ' | suggested: ' + (m.defaultEffort ?? '(none)')).join('\n') || 'No visible models returned.';
  notice.textContent = 'Catalog read only. No model setting has been changed.';
}));
select.addEventListener('change', render);
function change(mode) {
  const s = chosen();
  if (!s) return;
  return act(async () => {
    const changed = await request('panel_set_mode', { conversationId: s.conversationId, revision: s.revision, mode });
    if (changed.conversationId !== s.conversationId || changed.mode !== mode) throw Error('Unexpected response');
    Object.assign(s, changed);
    // The reservation label is only an earlier snapshot. Require another read.
    sessions = []; fill();
    notice.textContent = 'Mode saved for ' + changed.conversationId + '. Show conversations again to inspect current state.';
  });
}
native.addEventListener('click', () => change('native'));
hybrid.addEventListener('click', () => change('hybrid'));
render();
app.connect().then(() => { connected = true; notice.textContent = 'Ready. Show observed conversations to choose one explicitly.'; render(); })
  .catch(() => { notice.textContent = 'Antigravity MCP Apps connection unavailable.'; });
