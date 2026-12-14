// CI copies this fixture next to the assembled extension modules, after npm ci.
// Uses the real installed SDK but no Codex process, account, host or model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { GuardedTransport } from './guarded-transport.mjs';
import { SessionPolicy } from './session-policy.mjs';
import { authorizeHook, authorizeBridgeRequest, RECEIPT_KEY } from './dispatch-boundary.mjs';

const session = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('assembled SDK stdio consumes exact receipts before tool schema and requires admission', { timeout: 15000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sdk-boundary-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const policy = new SessionPolicy(dir);
  policy.observe(session, dir); policy.setMode(session, 'hybrid', 0);
  const input = new PassThrough(), output = new PassThrough();
  const server = new McpServer({ name: 'fixture', version: '0.1.0' });
  let calls = 0, allowed = false;
  server.registerTool('codex_run', { inputSchema: { prompt: z.string() } }, async args => {
    calls++;
    return { content: [{ type: 'text', text: JSON.stringify(args) }] };
  });
  const transport = new GuardedTransport(new StdioServerTransport(input, output),
    message => authorizeBridgeRequest(policy, message), authorized => {
      assert.equal(authorized.conversationId, session);
      assert.ok(!Object.hasOwn(authorized.message.params.arguments, RECEIPT_KEY));
      return allowed;
    });
  t.after(async () => { await server.close(); input.destroy(); output.destroy(); });
  let seq = 0, buffer = '';
  const pending = new Map();
  output.setEncoding('utf8');
  output.on('data', chunk => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const message = JSON.parse(buffer.slice(0, newline)); buffer = buffer.slice(newline + 1);
      const resolve = pending.get(message.id);
      if (resolve) { pending.delete(message.id); resolve(message); }
    }
  });
  const write = message => input.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const request = (method, params = {}) => new Promise(resolve => {
    const id = ++seq; pending.set(id, resolve); write({ id, method, params });
  });
  const run = args => request('tools/call', { name: 'codex_run', arguments: args });
  const args = { prompt: 'fixture only' };
  const issue = (id, lazy = false) => {
    const raw = lazy ? { ServerName: 'codex_bridge', ToolName: 'codex_run', Arguments: args } : args;
    const hook = authorizeHook(policy, { hookEventName: 'PreToolUse', conversationId: session, cwd: dir,
      toolCall: { id, name: lazy ? 'call_mcp_tool' : 'mcp_codex_bridge_codex_run', args: raw } });
    assert.equal(hook.decision, 'allow');
    return lazy ? hook.overwrite.Arguments : { ...raw, ...hook.overwrite };
  };
  const denied = reply => assert.equal(reply.error?.code, -32000, JSON.stringify(reply));
  await server.connect(transport);
  const init = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fixture', version: '0.1.0' } });
  assert.ok(init.result, JSON.stringify(init));
  write({ method: 'notifications/initialized' });
  assert.ok((await request('tools/list')).result.tools.some(tool => tool.name === 'codex_run'));
  denied(await run(args));
  const refused = issue('admission-denied'); denied(await run(refused));
  allowed = true; denied(await run(refused));
  for (const lazy of [false, true]) {
    const raw = issue('host-' + lazy, lazy);
    denied(await run({ ...raw, prompt: 'modified' }));
    const response = await run(raw);
    assert.deepEqual(JSON.parse(response.result.content[0].text), args);
    assert.ok(!JSON.stringify(response).includes(raw[RECEIPT_KEY].nonce));
    denied(await run(raw));
  }
  const disabled = issue('disabled'); policy.setMode(session, 'native', 1);
  denied(await run(disabled));
  assert.equal(calls, 2);
});
