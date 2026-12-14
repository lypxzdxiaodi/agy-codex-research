// Build-time transformation of the reviewed upstream server, not a runtime fallback.
export function guardedEntry(source) {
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
    'const policy = new SessionPolicy();',
    'const guard = new BridgeStartGuard(bridge, policy, new WorkspaceReservations(policy), { userPresenter: windowsUserPresenter });',
    'const registerGuardedTool = (name, config, handler) => server.registerTool(name, config, guard.wrap(name, handler));',
    'const json = '
  ].join('\n'));
  once('await server.connect(new StdioServerTransport());', [
    "registerGuardedTool('codex_recover', { description: 'Request explicit local user confirmation to release an uncertain owned reservation; does not stop writers.', inputSchema: { thread_id: z.string() } }, () => { throw Error('Guard required'); });",
    'await server.connect(guard.transport(new StdioServerTransport()));'
  ].join('\n'));
  return source;
}
export const hookConfig = () => ({
  'research-session': {
    PreInvocation: [{ type: 'command', command: 'node ./research-governance/session-hook.mjs', timeout: 10 }],
    PreToolUse: [{ matcher: 'call_mcp_tool|mcp_codex_bridge_.*|mcp_agy-codex-research_bridge_.*',
      hooks: [{ type: 'command', command: 'node ./research-governance/session-hook.mjs', timeout: 10 }] }]
  }
});
