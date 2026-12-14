import { readFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SessionPolicy } from './session-policy.mjs';
import { WorkspaceReservations } from './workspace-reservations.mjs';
import { windowsUserPresenter } from './local-user-prompt.mjs';
import { createPanelServer } from './panel-mcp.mjs';
import { AppServer } from '../lib/app-server.mjs';
import { modelCatalogReader } from './model-catalog.mjs';
const catalogReader = modelCatalogReader(() => {
  const app = new AppServer(process.env.CODEX_BIN || 'codex', {
    onNotification() {}, onExit() {},
    onServerRequest(id) { app.respondError(id, 'No user requests accepted in the model catalog connection'); }
  }, { rpcTimeoutMs: 10000 });
  return app;
});
const policy = new SessionPolicy();
const html = readFileSync(new URL('./panel.html', import.meta.url), 'utf8');
const server = createPanelServer({ policy, reservations: new WorkspaceReservations(policy), presenter: windowsUserPresenter, html, catalogReader });
await server.connect(new StdioServerTransport());
