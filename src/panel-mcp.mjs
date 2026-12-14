// Separate control-plane server: no Codex execution, approvals or governance tools.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { ControlPanel } from './control-panel.mjs';

export const PANEL_URI = 'ui://agy-research/control.html';
const empty = z.strictObject({});
const text = message => ({ content: [{ type: 'text', text: message }] });
export function createPanelServer({ policy, reservations, presenter, html, catalogReader, statusReader }) {
  if (typeof html !== 'string' || !html.length || Buffer.byteLength(html) > 10 * 1024 * 1024) throw Error('Build the offline control panel first.');
  const panel = new ControlPanel(policy, reservations, presenter, catalogReader, statusReader);
  const server = new McpServer({ name: 'agy-research-control', version: '0.2.0' });
  registerAppResource(server, 'Collaboration controls', PANEL_URI, {
    mimeType: RESOURCE_MIME_TYPE,
    _meta: { ui: { csp: {} } }
  }, async () => ({ contents: [{ uri: PANEL_URI, mimeType: RESOURCE_MIME_TYPE, text: html, _meta: { ui: { csp: {} } } }] }));
  registerAppTool(server, 'panel_open', {
    title: 'Gemini / Codex collaboration',
    description: 'Open the control panel. Does not disclose sessions, change settings or start work.',
    inputSchema: empty,
    _meta: { ui: { resourceUri: PANEL_URI }, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Gemini / Codex' }] } }
  }, async () => text('Open the collaboration side panel in Antigravity App. Select an observed conversation explicitly.'));
  const helper = (name, description, inputSchema, run) => registerAppTool(server, name, {
    description, inputSchema, _meta: { ui: { resourceUri: PANEL_URI, visibility: ['app'] } }
  }, async (args, extra) => {
    try {
      const result = await run(args, extra.signal);
      return { ...text('Local user confirmation completed. View the result in the panel.'), structuredContent: result };
    } catch {
      return { ...text('Control panel request denied or unavailable. Refresh and explicitly confirm locally.'), isError: true };
    }
  });
  helper('panel_list', 'Request local user confirmation to view observed conversations.', empty, (a,s) => panel.list(a,s));
  helper('panel_models', 'Request local confirmation to read the configured Codex model catalog. Does not start a task.', empty, (a,s) => panel.models(a,s));
  helper('panel_set_mode', 'Request local user confirmation to change the exact selected conversation mode.', z.strictObject({
    conversationId: z.string(), revision: z.number().int().nonnegative(), mode: z.enum(['native','hybrid'])
  }), (a,s) => panel.setMode(a,s));
  helper('panel_set_model', 'Request explicit local user confirmation to save an exact model and effort for future work in the selected conversation. Does not start or change existing work.', z.strictObject({
    conversationId: z.string(), revision: z.number().int().nonnegative(), model: z.string(), effort: z.string()
  }), (a,s) => panel.setModelPreference(a,s));
  helper('panel_thread_status', 'Request explicit local confirmation to inspect advisory stored status for an exact owned thread. Does not resume, stop or release work.', z.strictObject({
    conversationId: z.string(), revision: z.number().int().nonnegative(), threadId: z.string()
  }), (a,s) => panel.threadStatus(a,s));
  return server;
}
