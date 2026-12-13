# Release gates / acceptance

## Offline CI
- node --test: state transitions, approval gate, duplicate dispatch, canonical Git root, wrong thread, new thread reuse, independent review, model profile, crash uncertainty, protocol errors, assembly fixture and no overwrite.
- CI matrix Linux/Windows/macOS, Node 20/22. No paid models, no credentials.

## Before release (not yet performed)
1. Clone and inspect actual upstream pinned commit; preserve licenses, run npm ci and upstream npm test. Inspect any npm lifecycle scripts; never paste auth tokens into CI.
2. Install in a test Antigravity profile with temporary Git repo. Ensure both native and governance tools load. Check actual tool schema and name prefix. Test old conversation reload, not deleting existing sessions.
3. Start one small approved code task, verify no edits before approval, actual model/effort and diff, thread ID, follow-up same thread. Verify read-only fresh lane and approval UX. Confirm local ChatGPT account is used without extra API key.
4. Try invalid thread/cwd, transport timeout, abort, quota exhaustion, restart MCP/IDE; check manual reconciliation, no duplicate turn. Verify long training survives only when explicitly launched under a separate process manager.
5. Validate Windows PATH/launcher and remote SSH home, root, Node/Codex binaries, auth. No concurrent IDE Codex turns on same thread. Verify git status before/after; no real ledger files tracked.
6. Review security boundaries: direct tools bypass, user CLI not authenticated, ledger path scope, stale locks, sensitive data, history context and preexisting sandbox permissions. Do not advertise hard enforcement until proxy and access controls exist.

For issues provide OS, Antigravity/Codex/Node versions, upstream commit, sanitized tool error, reproduction, expected/actual result; never upload secrets or raw personal history.

- Release additionally requires remediation of critical production dependency advisories; inspect audit JSON from CI. See DEVELOPMENT_ROADMAP.md for session and UI gates.

## Dependency and test isolation gate
Root tests must enumerate only root test/*.test.mjs, never vendor E2E fixtures. Assembled package applies cross-spawn ^7.1.1 override; run npm install --package-lock-only --ignore-scripts --no-audit --no-fund before npm ci until a verified derived lock is committed. Production audit must pass; capture and pin the resolved lock before release. Vendor tree remains unchanged.

## Task governance and progression
- Require the development register consistency test and review actual evidence at each dependency gate. The structural test does not verify CI remotely or substitute for human acceptance.
- Runtime governance must satisfy AGY-004 and all checks in TASK_GOVERNANCE.md before preview packaging. No forced session split or automatic task acceptance on archive.

- P2 transport gate: verify the staged GuardedTransport with the actual pinned SDK and assembled fake-Codex bridge. Callback fixtures alone do not establish SDK compatibility or host transport. Cancellation and reconciliation must be scoped to owned work; unknown protocol operations fail closed.

- P2 reservation gate: verify persistent exclusion across independent processes, mode changes and linked worktrees; correlate exact trusted upstream lifecycle events before releasing a reservation. Unknown outcomes retain exclusion. Test early notification ordering, restart recovery, canonical cwd forwarding and owned reconciliation while disabled. The reservation primitive is not runtime enforcement and cannot constrain native or external processes.

- P2 lifecycle gate: consume the original receipt revision (never substitute a fresh read), validate tool schema before durable admission, forward canonical cwd, bind thread/turn only through correlated actual app-server responses, and settle only exact terminal events. The staged coordinator fixture and real-store tests do not substitute for actual bridge wiring or restart reconciliation. Worktree starts and steer are unsupported by the staged coordinator.

- P2 staged guarded bridge fixture: lifecycle commit d599074b5763e719c26baedea84af819a0faa27e passed all 8 jobs in run 49114199249. New fixture exercises original pinned server callbacks with actual SDK and Bridge/AppServer using fake Codex, not desktop or paid models; hosted results pending. No production activation or P2 acceptance.

- Guarded start CI 49120866870 for d6505c39b1dc1ee195c4eecb149a2dddc0d958cb passed 8/8, including actual original SDK/Bridge fixture on Linux/macOS and upstream fake-Codex 24/24 each. Extended owned status/wait/interrupt/steer fixture and native-mode receipt tests pending CI. No real host or production claim.

- Scoped control CI 49121118743 for 6e6ab6656cffe53ffe58a209bf64b81a8b961d25 passed 8/8. New owned request helper tests 3/3 locally; expanded original-handler fake-Codex tests for normal/early approvals, negative replies in native, foreign/replay/positive rejection and question blocking pending hosted CI. Trusted affirmative user approval/question response and restart/cancellation remain required. No desktop or production claim.

- Owned request CI 49126748871 failed 7/8 jobs (stale respond boundary assertion on six root jobs, asynchronous interrupt/terminal ordering on Linux). Regression tests now require native/hybrid eager/lazy respond receipts, exact terminal polling and retention of exclusion after acknowledgement until a matching terminal notification. New CI pending; AGY-002 remains active.

- Regression-fix CI 49139182604 passed 8/8. Staged Windows native local confirmation presenter renders the complete bounded App Server request in a read-only dialog and accepts only explicit one-shot ordinary command approval or exact user-entered question answers. No model-provided answer, session grant, network/permission escalation or file change without a verified full change preview. The CLI ignores app-only MCP visibility according to https://antigravity.google/docs/mcp-apps/, so visibility metadata is not authorization. The Windows presenter is not yet wired to the bridge; local Node 22 validation tests 3/3, hosted CI pending. Native GUI is untested; non-Windows/headless operation fails closed. Same-OS-user compromise is outside the boundary. Next: bind exact owned live request and revision before/after the dialog; no positive model-callable response.

- Local presenter CI 49145680180 passed 8/8. Guarded callback now permits request-id-only codex_respond to request an explicitly injected local user presenter. Model-proposed positives/answers remain blocked. Exact request object, raw ID, reservation/turn and payload are rechecked after confirmation; policy revision and ownership are rechecked before the synchronous upstream reply send. One dialog per bridge, single-use response. Secret questions and broader permission grants remain unsupported. Fake presenter tests exercise original assembled server callbacks, not the real native dialog. Presenter defaults absent; no production activation. Hosted tests pending.

- Guarded local-confirmation CI 49145903227 passed 8/8. Codex App Server documentation (https://developers.openai.com/codex/app-server) specifies `serverRequest/resolved` with threadId/requestId for cleared requests. Pinned upstream removes requests by raw ID only; staged guard now handles the notification itself, requiring an exact thread and typed raw ID, waking report listeners, and invalidating pending confirmation without releasing the workspace. Deterministic guard/helper regressions cover revision changes (including toggling back), foreign access, negative cancel, and exact withdrawal. New hosted CI pending; not an actual Windows dialog or production activation. MCP client cancellation and restart recovery remain open.

- Withdrawal/race CI 49151920832 passed 8/8. Staged single explicit owned codex_status on a detached thread now reads exact metadata with thread/read (no resume) and at most one latest turn with thread/turns/list, per https://developers.openai.com/codex/app-server. Both modes can inspect; recheck ownership, exact captured policy revision and unchanged reservation at every boundary. Require exact thread ID/cwd and idle/notLoaded runtime before checking exact latest terminal turn. Return only bounded status evidence, not history or an inferred completion. No release, no new work, no detached wait/control, no multi-thread detached query, no fallback for unsupported RPCs. New guard and real-store fixtures pending CI; actual assembled restart and explicit safe settlement still required.

## Assembled restart and same-bridge disconnect fixture

Detached diagnostic CI 49152130777 passed 8/8. Stale local reports after AppServer exit now take the same bounded read-only diagnostic path when the in-memory lifecycle is uncertain. The assembled POSIX CI fixture starts two real MCP bridge/SDK processes in succession with independent offline fake AppServer history and a shared persistent reservation store. It checks exact read-only RPC parameters, foreign/missing authorization rejection before spawning AppServer, mode-off status, mismatched latest turn, non-idle runtime, sanitized output and retained exclusion. A lost terminal notification is simulated; no real Codex model, real Codex persistence or Antigravity desktop is exercised. Hosted CI pending. Terminal history in a new AppServer process is not by itself evidence that the original writer has stopped. No release is implemented; explicit settlement needs a trustworthy cross-process lifecycle fence and exact evidence. Production remains disabled.
