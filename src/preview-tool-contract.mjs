// Model-facing contract for the guarded preview. The transport and lifecycle
// guard remain the authorization boundary; hiding a tool is not authorization.
const descriptions = Object.freeze({
  codex_run: 'Start a scoped Codex task only in an explicitly enabled conversation with a user-selected model and reasoning effort, or continue its explicitly owned thread. Model and effort are set only in the control panel. For engineering review use a fresh read-only task. No worktrees, concurrent writers, unrestricted sandbox, or automatic approval. Wait using the returned thread ID; verify actual changes.',
  codex_wait: 'Wait for explicitly owned live Codex threads. Supply thread_id or thread_ids; does not start or stop work.',
  codex_status: 'Read status for explicitly supplied owned thread IDs. After a restart, only a single owned thread can be inspected; no enumeration.',
  codex_respond: 'For an owned pending request, provide request_id and omit decision and answers to request trusted local user confirmation. Only decline or cancel may be supplied directly. Never approve or answer on the user’s behalf.',
  codex_steer: 'Give additional instructions to an owned live turn in hybrid mode only.',
  codex_interrupt: 'Explicitly request interruption of an owned live turn. Acknowledgement is not proof of termination.',
  codex_review: 'Start a scoped independent read-only review only in an explicitly enabled conversation; verify the returned findings.',
  codex_models: 'List models and reasoning efforts reported by the actual Codex login. Do not invent model or speed settings.',
  codex_recover: 'Request explicit local user confirmation to release a witnessed uncertain owned reservation. Does not stop writers.'
});
const blocked = new Set(['codex_worktree', 'codex_compact', 'codex_threads', 'codex_review']);
export function previewToolConfig(name, config, z) {
  if (blocked.has(name)) return null;
  if (!Object.hasOwn(descriptions, name)) throw Error('Unexpected preview tool');
  const inputSchema = { ...config.inputSchema };
  if(inputSchema.wait_seconds)inputSchema.wait_seconds=inputSchema.wait_seconds.describe('Omit for the session default. Wait at most 300 seconds. Background runs return immediately. A timeout never cancels execution.');
  if (name === 'codex_run') {
    // The raw guard rejects these fields even if SDK parsing strips them.
    delete inputSchema.model;
    delete inputSchema.effort;
    inputSchema.agy_task = z.object({taskId:z.number().int().positive(),taskRevision:z.number().int().positive(),linkCount:z.number().int().positive()}).strict().optional().describe('When optional task governance is enabled, select the exact locally approved task revision and association. Omit otherwise.');
    inputSchema.thread_id = z.string().optional().describe('Only an explicitly owned thread in this conversation.');
    inputSchema.sandbox = z.enum(['read-only', 'workspace-write']).optional().describe('Sandbox for the scoped task; default from Codex configuration.');
    inputSchema.approval = z.enum(['untrusted', 'on-request']).optional().describe('Approval policy; automatic approval is unavailable.');
    inputSchema.worktree = z.literal(false).optional().describe('Worktrees are unavailable; omit or use false.');
  } else if (name === 'codex_status') {
    inputSchema.thread_ids = z.array(z.string()).min(1).max(32).describe('Explicit owned thread IDs; never enumerate.');
  } else if (name === 'codex_respond') {
    inputSchema.decision = z.enum(['decline', 'cancel']).optional().describe('Omit to request local confirmation; only negative replies may be provided directly.');
    // Keep the field visible for strict rejection by the guard, rather than
    // allowing SDK unknown-key stripping to turn a supplied answer into a prompt.
    inputSchema.answers = inputSchema.answers.describe('Unsupported caller-provided answers; omit. The user answers in the trusted local dialog.');
  }
  return { ...config, description: descriptions[name], inputSchema };
}
