import fs from 'node:fs';
import { SessionPolicy, preToolUse } from './session-policy.mjs';
let e;
try {
  e = JSON.parse(fs.readFileSync(0, 'utf8'));
  const policy = new SessionPolicy();
  const result = e.hookEventName === 'PreToolUse' ? preToolUse(policy, e) :
    e.hookEventName === 'PreInvocation' ? policy.invocation(e.conversationId, e.cwd) : {};
  console.log(JSON.stringify(result));
} catch (error) {
  // Hook failures otherwise fail open in the host. Never globally block unrelated tools.
  console.error('[research-session]', error.message);
  console.log(JSON.stringify(e?.hookEventName === 'PreToolUse' ?
    preToolUse({read(){throw Error('unavailable');}}, e) : {}));
}
