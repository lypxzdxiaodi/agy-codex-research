// Build-time transformation of the reviewed upstream server, not a runtime fallback.
export function guardedEntry(source) {
  // Git checkout may use CRLF (Windows); normalize only line endings.
  // All structural anchors and the pinned inventory must still match.
  source = source.replaceAll('\r\n', '\n');
  const once = (a, b) => {
    if (source.split(a).length !== 2) throw Error('Pinned server anchor changed');
    source = source.replace(a, b);
  };
  if (source.split('server.registerTool(').length !== 12) throw Error('Pinned tool inventory changed');
  source = source.replaceAll('server.registerTool(', 'registerGuardedTool(');
  once('const json = ', [
    "import { BridgeStartGuard } from './research-governance/bridge-start-guard.mjs';",
    "import { SessionPolicy } from './research-governance/session-policy.mjs';",
    "import { WorkspaceReservations } from './research-governance/workspace-reservations.mjs';",
    "import { windowsUserPresenter } from './research-governance/local-user-prompt.mjs';",
    "import { previewToolConfig } from './research-governance/preview-tool-contract.mjs';",
    'const policy = new SessionPolicy();',
    'const guard = new BridgeStartGuard(bridge, policy, new WorkspaceReservations(policy), { userPresenter: windowsUserPresenter });',
    'const registerGuardedTool = (name, config, handler) => { const safe = previewToolConfig(name, config, z); if (safe) return server.registerTool(name, safe, guard.wrap(name, handler)); };',
    'const json = '
  ].join('\n'));
  once('await server.connect(new StdioServerTransport());', [
    "registerGuardedTool('codex_recover', { description: 'Request explicit local user confirmation to release an uncertain owned reservation; does not stop writers.', inputSchema: { thread_id: z.string() } }, () => { throw Error('Guard required'); });",
    'await server.connect(guard.transport(new StdioServerTransport()));'
  ].join('\n'));
  // The original instructions suggest unowned enumeration, autonomous replies
  // and worktrees, none of which the scoped preview permits.
  const start = source.indexOf("      'Bridge to OpenAI Codex via codex app-server.");
  const end = source.indexOf("\n  },\n);", start);
  if (start < 0 || end < 0) throw Error('Pinned server instructions changed');
  source = source.slice(0, start) + "      'Optional conversation-scoped Codex execution. Native by default. Only delegate when enabled in this conversation. Use explicit owned thread IDs for status and wait. Never start another writer or infer a thread from history. For pending requests, request local user confirmation; never approve or answer on behalf of the user. Disabling collaboration does not stop existing work. Select a model and reasoning effort in the control panel before dispatch. Do not supply model or effort in tool arguments. For engineering review use a fresh read-only codex_run, not native review. Worktree, compact and thread enumeration are unavailable.'," + source.slice(end);
  return source;
}
export const hookConfig = () => ({
  'research-session': {
    PreInvocation: [{ type: 'command', command: 'node ./research-governance/session-hook.mjs', timeout: 10 }],
    PreToolUse: [{ matcher: 'call_mcp_tool|mcp_codex_bridge_.*|mcp_agy-codex-research_bridge_.*',
      hooks: [{ type: 'command', command: 'node ./research-governance/session-hook.mjs', timeout: 10 }] }]
  }
});
