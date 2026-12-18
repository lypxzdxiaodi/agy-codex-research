import { readFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SessionPolicy } from './session-policy.mjs';
import { WorkspaceReservations } from './workspace-reservations.mjs';
import { localUserPresenter } from './local-user-prompt.mjs';
import { createPanelServer } from './panel-mcp.mjs';
import { directPanelEnabled } from './panel-clicks.mjs';
import { AppServer } from '../lib/app-server.mjs';
import { modelCatalogReader } from './model-catalog.mjs';
import { StoredThreadRecovery } from './stored-thread-recovery.mjs';
import { quotaReader,readCodexWindows,readGoogleWindows } from './usage-limits.mjs';
import { sessionUsage } from './session-usage.mjs';
const catalogReader = modelCatalogReader(() => {
  const app = new AppServer(process.env.CODEX_BIN || 'codex', {
    onNotification() {}, onExit() {},
    onServerRequest(id) { app.respondError(id, 'No user requests accepted in the model catalog connection'); }
  }, { rpcTimeoutMs: 10000 });
  return app;
});
const policy = new SessionPolicy();
const html = readFileSync(new URL('./panel.html', import.meta.url), 'utf8');
const reservations = new WorkspaceReservations(policy);
const statusReader = async (scope, signal) => {
  if (signal?.aborted) throw Error('Canceled');
  // Independent diagnostic-only process. Never resume a thread or run a turn.
  const app = new AppServer(process.env.CODEX_BIN || 'codex', {
    onNotification() {}, onExit() {},
    onServerRequest(id) { app.respondError(id, 'No user requests accepted in the diagnostic connection'); }
  }, { rpcTimeoutMs: 10000 });
  let closing;
  const close=()=>closing??=Promise.resolve().then(()=>app.close());
  const abort=()=>{void close().catch(()=>{})};
  signal?.addEventListener('abort',abort,{once:true});
  try {
    if(signal?.aborted)throw Error('Canceled');
    const recovery = new StoredThreadRecovery(policy, reservations, (method, params) => {
      if (signal?.aborted || !['thread/read','thread/turns/list'].includes(method)) throw Error('Diagnostic unavailable');
      return app.call(method, params);
    });
    return await recovery.inspect(scope);
  } finally { signal?.removeEventListener('abort',abort); await close(); }
};
const limits=quotaReader(readGoogleWindows,()=>readCodexWindows(()=>{
  const app=new AppServer(process.env.CODEX_BIN||'codex',{
    onNotification(){},onExit(){},
    onServerRequest(id){app.respondError(id,'Read-only limits connection')}
  },{rpcTimeoutMs:18000});
  return app;
}));
const usageReader=id=>sessionUsage(policy,reservations,id,process.env.CODEX_HOME);
const server = createPanelServer({ policy, reservations, presenter: localUserPresenter, html, catalogReader, statusReader, directClicks:directPanelEnabled(), usageReader, limits });
await server.connect(new StdioServerTransport());
