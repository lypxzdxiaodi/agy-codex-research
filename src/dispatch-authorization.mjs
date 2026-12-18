// Internal primitive: only a trusted host hook may issue. Never expose issue as an MCP tool.
import { createHash, randomBytes } from 'node:crypto';
import { observedDirectory } from './session-policy.mjs';

const TTL_MS = 30_000;
const MAX_RECEIPTS = 64;
const starts = new Set(['codex_run', 'codex_review', 'codex_steer']);
const operations = new Set([...starts, 'codex_status', 'codex_wait', 'codex_interrupt', 'codex_respond', 'codex_recover']);
const modeAllows = (s, tool) => s.observed && (!starts.has(tool) || s.mode === 'hybrid');
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = () => { throw Error('Dispatch authorization denied'); };

// Bind raw JSON arguments before schema defaults/coercion. Object key order is irrelevant.
function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + Array.from(value, canonical).join(',') + ']';
  if (value && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return fail();
}
function operationHash(tool, args) {
  if (!operations.has(tool) || !args || Array.isArray(args) || typeof args !== 'object') fail();
  return digest(canonical([tool, args]));
}
function callHash(id) {
  if (typeof id !== 'string' || !id.trim() || id.length > 1024) fail();
  return digest(id);
}
function receipts(s, now) {
  const list = s.dispatchReceipts ?? [];
  if (!Array.isArray(list)) fail();
  return list.filter(r => r.expires > now);
}
function checkTime(now) { if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - TTL_MS) fail(); }

export function issueDispatch(policy, { conversationId, callId, tool, args, hostCwd }, now = Date.now()) {
  checkTime(now);
  const op = operationHash(tool, args), call = callHash(callId);
  const nonce = randomBytes(32).toString('hex');
  let authorization;
  policy.mutate(conversationId, s => {
    if (!modeAllows(s, tool)) fail();
    // The current trusted PreToolUse cwd must agree with the observed policy
    // for new work. Check under the same lock as receipt issuance.
    if (['codex_run', 'codex_review'].includes(tool) &&
        (!s.cwd || observedDirectory(hostCwd) !== s.cwd)) fail();
    const list = receipts(s, now);
    if (list.length >= MAX_RECEIPTS || list.some(r => r.call === call)) fail();
    authorization = { conversationId: s.id, callId, nonce };
    return { ...s, dispatchReceipts: [...list, {
      call, op, token: digest(nonce), revision: s.revision,
      issued: now, expires: now + TTL_MS, consumed: false
    }] };
  });
  return authorization;
}

// This must run at the actual dispatch boundary. A receipt is not user approval,
// workspace exclusion, thread ownership, or proof of a host identity by itself.
export function consumeDispatch(policy, authorization, tool, args, now = Date.now()) {
  checkTime(now);
  if (!authorization || typeof authorization.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(authorization.nonce)) fail();
  const { conversationId, callId, nonce } = authorization;
  const op = operationHash(tool, args), call = callHash(callId), token = digest(nonce);
  const consumed = policy.mutate(conversationId, s => {
    if (!modeAllows(s, tool)) fail();
    const list = receipts(s, now);
    const receipt = list.find(r => r.token === token && r.call === call);
    if (!receipt || receipt.consumed !== false || receipt.op !== op || receipt.revision !== s.revision ||
        now < receipt.issued || now >= receipt.expires) fail();
    return { ...s, ...(tool==='codex_run'?{lastDispatchAt:now}:{}),
      dispatchReceipts: list.map(r => r === receipt ? { ...r, consumed: true } : r) };
  });
  return { conversationId: consumed.id, revision: consumed.revision };
}
