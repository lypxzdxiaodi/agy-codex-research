// Staged hook / raw MCP adapter. Do not register until ownership and host transport are verified.
import { issueDispatch, consumeDispatch } from './dispatch-authorization.mjs';

export const RECEIPT_KEY = '__agy_dispatch_receipt';
const scoped = new Set(['codex_run', 'codex_review', 'codex_steer', 'codex_status', 'codex_wait', 'codex_interrupt', 'codex_respond', 'codex_recover']);
const servers = ['codex_bridge', 'agy-codex-research_bridge'];
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
const deny = () => ({ decision: 'deny', reason: 'Codex session authorization unavailable.' });
const fail = () => { throw Error('Codex session authorization unavailable.'); };

// Antigravity attaches a UI-only summary at PreToolUse. It may be absent
// on the MCP wire. Never pass this metadata to a handler or weaken binding
// for any executable argument (including nested fields).
function executable(input) {
  if(!object(input))fail();
  const {toolSummary,...args}=input;
  if(toolSummary!==undefined&&typeof toolSummary!=='string')fail();
  return args;
}

// Unknown bridge tools are deliberately denied until ownership is implemented.
// All scoped operations need receipts; the bridge still verifies ownership.
function classify(tool) {
  return scoped.has(tool) ? 'dispatch' : tool === 'codex_models' ? 'public' : 'blocked';
}
function identify(call) {
  if (call?.name === 'call_mcp_tool' && servers.includes(call.args?.ServerName))
    return { tool: call.args.ToolName, args: call.args.Arguments, lazy: true };
  const prefix = servers.map(s => `mcp_${s}_`).find(p => typeof call?.name === 'string' && call.name.startsWith(p));
  return prefix ? { tool: call.name.slice(prefix.length), args: call.args, lazy: false } : null;
}

// Only a host-invoked PreToolUse process may call this. Never expose via MCP.
// The documented shallow overwrite replaces the whole lazy Arguments object.
// Non-object lazy payloads fail closed until actual host behavior is verified.
export function authorizeHook(policy, event, now = Date.now()) {
  const call = identify(event?.toolCall);
  if (!call) return { decision: 'allow' };
  try {
    if (event.hookEventName !== 'PreToolUse' || !object(call.args) || Object.hasOwn(call.args, RECEIPT_KEY)) return deny();
    const kind = classify(call.tool);
    if (kind === 'public') return { decision: 'allow' };
    if (kind !== 'dispatch') return deny();
    const receipt = issueDispatch(policy, { conversationId: event.conversationId,
      callId: event.toolCall.id, tool: call.tool, args: executable(call.args), hostCwd: event.cwd }, now);
    return { decision: 'allow', overwrite: call.lazy
      ? { Arguments: { ...call.args, [RECEIPT_KEY]: receipt } }
      : { [RECEIPT_KEY]: receipt } };
  } catch { return deny(); }
}

// Call before SDK argument parsing, defaults, or upstream logging. Forward only
// the returned request, never the original. This is not yet a thread/workspace gate.
export function authorizeBridgeRequest(policy, message, now = Date.now()) {
  if (!object(message) || message.method !== 'tools/call' || message.jsonrpc !== '2.0' ||
      !Object.hasOwn(message, 'id') || !object(message.params)) return fail();
  const { name, arguments: raw = {} } = message.params;
  if (!object(raw)) return fail();
  const kind = classify(name);
  if (kind === 'blocked') return fail();
  if (kind === 'public') {
    if (Object.hasOwn(raw, RECEIPT_KEY)) return fail();
    return { message, conversationId: null };
  }
  if (!Object.hasOwn(raw, RECEIPT_KEY)) {
    console.error('[agy-dispatch] missing hook receipt');
    return fail();
  }
  const { [RECEIPT_KEY]: receipt, ...payload } = raw;
  const args=executable(payload);
  try {
    const context = consumeDispatch(policy, receipt, name, args, now);
    return { ...context, message: { ...message, params: { ...message.params, arguments: args } } };
  } catch { console.error('[agy-dispatch] receipt rejected');return fail(); }
}
