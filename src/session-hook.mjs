import fs from 'node:fs';
import { SessionPolicy } from './session-policy.mjs';
import { authorizeHook } from './dispatch-boundary.mjs';
import { WorkspaceReservations } from './workspace-reservations.mjs';
import { restartNote } from './restart-state.mjs';
let e;
try {
  e = JSON.parse(fs.readFileSync(0, 'utf8'));
  const policy = new SessionPolicy();
  const result = e.hookEventName === 'PreToolUse' ? authorizeHook(policy, e) :
    e.hookEventName === 'PreInvocation' ? policy.invocation(e.conversationId, e.cwd, e.transcriptPath,
      s=>restartNote(new WorkspaceReservations(policy).read(),s)) : {};
  console.log(JSON.stringify(result));
} catch {
  // Never include input or receipt values in diagnostics. The bridge denies
  // calls without a valid receipt even if the host ignores a failed hook.
  console.error('[research-session] Hook unavailable.');
  console.log(JSON.stringify(e?.hookEventName === 'PreToolUse' ?
    authorizeHook({read(){throw Error('unavailable');}}, e) : {}));
}
