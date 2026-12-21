# Changelog

## 0.3.0-preview.11

Add independent workspace diagnostics and explicit one-turn reconciliation in the conversation panel. Persist the originating process pair, check the exact latest turn twice, preserve ownership and suppress automatic replay. Guide the planner once on disconnect and recovery. Legacy tasks require separate offline verification.

## 0.3.0-preview.10

Add optional automatic collaboration with same-conversation notifications, configurable stage and wake limits, bounded result excerpts, pause and resume, and a recent stage history. The existing three delivery choices remain available. No automatic activation or shell fallback.

## 0.3.0-preview.9

Add per-conversation Standard, Economy and Background delivery, bounded waits and compact tool reports. Add local activity monitoring, explicit latest-result viewing and a cold-input advisory. Count distinct Gemini retries that reuse a step number. No automatic host wake-up or quota savings claim.

The preview installer can bind a dedicated Windows Codex executable and data directory to both MCP services. Managed updates retain the local paths even when Antigravity starts without the launcher's environment.
The installer resolves short Windows names and directory aliases consistently when checking for overlapping locations.

## 0.3.0-preview.8

Fix dispatch when the host strips toolSummary. Add a scoped usage panel with owned Codex execution evidence, Gemini-only counts, refresh deltas, seven-day trends and account quota windows. Keep titles and the history picker from Preview.7.

## 0.3.0-preview.7

Show local Antigravity titles and collaboration state in both pickers. Search by title, distinguish pending setup from applied settings and explain task governance before enabling it.

## 0.3.0-preview.6

Add opt-in direct clicks and inline one-time history review for trusted local hosts. Keep native confirmation as the default and for privileged actions. See docs/SESSION_MODE.md for the trust boundary.

## 0.3.0-preview.5

Add a local Gemini conversation picker, explicit profile setup before first observation, cancellable pending activation and an optional, fingerprint-bound one-time Codex history excerpt. No background inference. See docs/SESSION_MODE.md for limits.

## 0.3.0-preview.1 — first testable candidate (2026-12-14)
- Accept offline AGY-005 packaging and AGY-006 delivery on exact source 699e59d2ef5ed7d725543113daefa9ae81fc1003, CI 49395425540 (12/12), artifact 16811075748. Real desktop smoke and inference remain unverified; see docs/INSTALL_PREVIEW.md. Freeze this artifact for user testing.

## 0.2.0-dev
- Accept P3 offline on CI 49252395776 (8/8); activate AGY-004 and add v2 Store migration/backup, current-revision approval/acceptance and ordered dependency gate. Runtime governance incomplete; CI pending.
- Verify canonical-cwd status CI 49252017660 (8/8); wire opt-in POSIX Python/Tk local consent presenter to guarded bridge and panel, with fail-closed process tests. No desktop claim; CI pending.
- Record owned-status CI 49242929917 failure (macOS panel fixture); correct fake thread/read canonical cwd and assert exact reserved path. No production authorization change; new CI pending.
- Verify strict dispatch CI 49242369516 and model picker CI 49242591602 (both 8/8). Add locally confirmed advisory owned-thread status, read-only isolated diagnostic connection, picker and MCP fixture. New CI pending; no live process or desktop claim.
- Expose locally confirmed exact model/effort setter and explicit picker with stale snapshot clearing, persisted profile projection and actual panel MCP contract tests. Strict dispatch CI 49242369516 pending; no real desktop or P3 acceptance.
- Verify configured restart/race CI 49233674042 (8/8); enforce explicit profile at production dispatch, raw override denial, remove native review inventory, test actual configured entry. No picker save or desktop verification yet; new CI pending.
- Verify official panel CI 49211316738 (8/8); add explicit local-consent read-only Codex model catalog with bounded pagination and offline tests. No model setting or dispatch override yet; CI pending.
- Add separate official ext-apps 1.7.5 side panel, offline HTML build, explicit observed-session selection and local confirmation, configured entry and actual SDK contract fixtures. Backend CI 49211020358 passed 8/8; new CI pending. No real desktop or model settings yet.
- Accept P2 offline at 253fd3d / CI 49203883442 (8/8); activate P3. Add staged explicit local-consent panel list and revision-bound mode change backend, Windows prompt variants and tests. No active UI or real desktop; new CI pending.
- Repair reservation fixtures for revision-bound host workspace observations; test stale receipt admission after workspace removal/restoration and use current revisions for linked-worktree exclusion. CI 49197867647 failed six root jobs; both assembled jobs passed. New CI pending; no runtime authorization changes.
- Bind new dispatch receipt to current observed host cwd; clear stale workspace on empty observation and invalidate revision-bound receipts when workspace changes without stopping owned work. Scoped inventory CI 49197455902 passed 8/8. New CI pending.
- Align guarded assembled inventory, tool schemas, active routing, manifest and documentation with native-default direct conversation workflow; governance independent, no upstream subagent or blocked tools advertised. Preserve vendor and attribution. CRLF CI 49197140300 passed 8/8; new CI pending.
- Fix Windows CRLF-sensitive guarded source transform; add LF/CRLF and changed-anchor regression. Guarded assembly CI 49190456909 passed 8/8; configured-entry CI 49190566513 failed 2 Windows jobs, Linux configured fixture passed. New CI pending.
- Add configured assembled entry + actual hook subprocess integration fixture and replace upstream misleading collaboration instructions. CI pending.
- Wire guarded entry and host hook in assembled package; direct Node host launch, keep vendor untouched, isolate upstream raw test entry in CI. Cancellation CI 49183890269 passed 8/8. Configured entry runtime test and new CI pending.
- Explicitly isolate generic MCP cancellation and overlapping typed wire IDs; preserve existing turn/receipt/workspace ownership and test active wait with foreign colliding interrupt. Recovery cleanup CI 49183729537 passed 8/8; new CI pending; no production activation.
- Close cross-bridge stale cleanup/ownership race; add same-bridge and deferred cross-bridge confirmation fixtures and safe unwitnessed-crash quarantine guidance. Prior explicit recovery CI 49177672504 passed 8/8; new CI pending. No force unlock, desktop or production activation.
- Stage exact request-bound AppServer process generation and actual child-exit evidence without release; isolated child tests 2/2; assembled restart CI 49158406117 passed 8/8. New CI pending, no production activation.
- Add assembled restart fixture with independent fake AppServer history and same-bridge uncertain status recovery; previous detached diagnostic CI 49152130777 passed 8/8. New CI pending. Exclusion retained, no production activation.
- Add staged detached single-thread owned status via bounded read-only stored thread/turn metadata; retain exclusion and report only advisory evidence. New guard/real-store regressions pending CI. Prior withdrawal CI 49151920832 passed 8/8. No production activation.
- Handle guarded App Server request withdrawal by exact thread and typed raw request ID; test stale confirmation after policy revisions, explicit cancel, foreign access and withdrawal. Prior confirmation CI 49145903227 passed 8/8; new CI pending. No production activation.
- Integrate ID-only user confirmation initiation with staged guarded response path, exact request/revision rechecks and single-use result; fake presenter tests added, pending CI. Prior local presenter CI 49145680180 passed 8/8. Production remains disabled.
- Add staged Windows local confirmation presenter and strict one-shot command/question response validation; prior regression CI 49139182604 passed 8/8. Local tests 3/3; no bridge or desktop activation.
- Repair owned-request CI regressions: test scoped respond receipts instead of stale blanket deny, and distinguish interrupt acknowledgement from exact terminal settlement with bounded polling and a deterministic guard regression test. Failed CI 49126748871 recorded; new CI pending. No runtime change.
- Correlate guarded modern App Server requests with exact owned reservation/thread/turn and random request IDs; allow only decline/cancel, not affirmative grants or user answers without a trusted channel. Local helper tests 3/3; assembled fixture CI pending. Scoped control CI 49121118743 passed 8/8.
- Extend guarded fixture with mode-aware scoped receipts, explicit owned status/wait and exact live interrupt/steer; persistent uncertainty annotation. Prior actual guarded start CI 49120866870 passed all 8 jobs; expanded CI pending. Approval/restart/host integration not enabled.
- Add guarded start integration over original SDK callbacks and pinned Bridge RPC lifecycle, with exact canonical cwd and inline-review correlation. Isolated local tests 2/2; assembled fake-Codex fixture pending CI. Prior lifecycle CI 49114199249 all 8 jobs passed. Production launcher and hook unchanged.
- Propagate consumed policy revision into staged admission and add lifecycle coordinator with canonical cwd forwarding, exact RPC response correlation and bounded early terminal buffering. Local isolated fixtures 4/4; real-store integration added for CI. Reservation CI 49108412063 passed all 8 jobs. No active bridge or hook wiring.
- Stage persistent global workspace exclusion and thread/turn ownership with revision-checked admission and exact terminal settlement; local tests 5/5 including independent-process contention. No active bridge integration or automatic crash recovery. Canonical workspace CI 49103055775 passed all 8 jobs.
- Stage canonical workspace identity and overlap checks, including symlink escape, nested repositories and linked worktrees; local tests 4/4. No persistent lock or active admission yet. Transport CI 49102702379 and actual installed SDK fixture CI 49102828085 both passed all 8 jobs.
- Exercise the staged authorization decorator with the actual installed SDK stdio transport and a fixture McpServer in assembled POSIX CI. Local syntax check only; hosted result pending. No actual Codex process or host, and no production activation.
- Add staged MCP transport decorator with mandatory synchronous admission, sanitized forwarding and fail-closed protocol fixtures. No live assembly change; real SDK integration and ownership remain pending. Raw adapter CI 49097209736 passed all 8 jobs.
- Stage a host overwrite and raw MCP receipt-consumption adapter with fail-closed fixtures; not registered or connected to the assembled bridge. Existing receipt primitive CI passed (49091519593). New adapter CI pending; real host argument transport and ownership/reconciliation remain open.
- Add an internal short-lived single-use dispatch receipt primitive with policy revision, host call and exact raw argument binding; local tests cover rejection, replay and lock contention. Not connected to hooks or the bridge; no runtime security claim. CI pending.
- Adopt an evidence-based development task register and dependency consistency test; record P1 hosted CI evidence and exact P2 next action. Extend planned runtime governance to task dependencies, scope revision, migration and handoff. No runtime governance feature or host UI is claimed by this change.
- Scope root test discovery to governance tests; assembled bridge tests remain separate. Apply cross-spawn security override in assembled package and regenerate lock in CI before install; audit failures now fail CI. Exact resolved lock still requires verification and pinning before release.
- Fix Windows Node 20 test discovery; adapt only assembled upstream test fixture initialization deadline for slower macOS runners; capture dependency audit diagnostics. Verification pending.
- Vendor exact upstream codex-antigravity-plugin 0.2.1, commit ebdbfadab300f50eb6b9e0535767bfc57dbcafab; original LICENSE and NOTICE retained.
- Default local assembly from pinned vendor, preserve build provenance, restore gitignore.
- Implement conversation policy storage, default-native mode, revision-based routing messages, and hook policy tests. Not yet registered as a live hook or UI.
- Add cross-platform governance CI and POSIX assembled bridge integration CI. Results must be inspected before declaring success.

## 0.1.0
- Initial project ledger, Codex thread binding, task approvals, task lifecycle, MCP tools, rules, skills, assembly and offline tests.

- AGY-002: process witness CI 49164857988 passed 8/8; added staged assembled observed fake AppServer exit while MCP bridge survives, same-bridge and restarted owned diagnostics with retained exclusion. New CI pending.

- AGY-002: staged internal explicit recovery coordinator with exact snapshot CAS, fresh terminal evidence before/after trusted local consent, and durable-store regression. No runtime activation; CI pending.

- Staged explicit owned recovery tool, shared trusted local confirmation and stale uncertain lifecycle cleanup; observed-child-exit and internal recovery CI 8/8 each, new assembled regression pending CI.

- P3: verified bounded catalog CI 49218212152; stage exact locally confirmed model/effort preference CAS and fresh catalog matching, without exposing a setting that execution does not yet honor. Hosted regression results pending.

- P3: verified exact preference CAS CI 49225513910; wire configured profiles into guarded execution with fresh catalog, original revision admission, exact process and explicit model/effort RPCs. Deny unverified configured-profile native review; retain staged unset path until final picker integration. Hosted regression results pending.

- P3: configured dispatch CI 49226014192 passed 8/8; add fresh bridge configured restart/resume wire checks after explicit recovery and deterministic process-replacement send-boundary regressions. New CI pending.

- AGY-004: record initial v2 CI evidence; add scope intake, pre-dispatch scope revision history and exact revision approval/acceptance. New hosted tests pending.

- AGY-004: staged independent governance opt-in and local-confirmed observed conversation/owned-thread association history; no runtime tool exposure or task authorization. New hosted tests pending.

- AGY-004: use read-only shared policy lock for task association; add distinct Windows/Tk local confirmation kinds and process-boundary regression. Hosted CI pending.

- AGY-004: bind trusted local task approval to current scope and association; preserve superseded approval on handoff and refuse legacy prepare/accept for trusted tasks. Hosted CI pending.

- Bind optional governed dispatch to explicit locally approved task/revision/association, exact reservation and trusted terminal evidence; prevent legacy record/cancel or governed steering from bypassing the lifecycle. No UI activation yet; CI pending.

- Preserve the previous ungoverned reserve call shape and add cross-store admission/release failure injection and unaccepted dependency tests after CI 49273731395.

- AGY-004: propagate exact approved scope from the admitted Store into the actual Codex turn prompt; verify selected thread sandbox and add configured actual SDK governed reuse/rejection coverage. CI pending.

- AGY-004: extend configured actual SDK governed fresh review, live steer/opt-out and interruption tests; add governed witnessed-recovery assembled SDK fixture with isolated ledger and exact terminal evidence. CI pending.

- AGY-004: project exact running/uncertain checkpoints after durable reservation writes under the existing lock; preserve terminal evidence and exclusion on partial Store failures, with root and assembled SDK regression tests. CI pending.

- AGY-004: staged exact local cancellation of a stranded admission intent with policy/reservation/Store CAS, distinct presenter decision and no fabricated completion or dependency acceptance. CI pending.

- Verify orphan reconciliation CI 49296416081 (8/8); add exact settled local human task acceptance, dependency snapshot CAS, distinct local presenters and regression tests. Human attestation is not automatic validation; new CI pending.

- Correct the acceptance race fixture's missing blocker thread argument after CI 49306484707 (Linux Node 22 106/107); no production changes, new CI pending.

- Retire legacy production governance MCP/CLI and routing skill; add locally confirmed independent governance toggle to actual MCP Apps panel. Trusted acceptance CI 49306735042 passed 8/8; new assembly and SDK checks pending CI. Task management UI remains incomplete.

- Add locally confirmed bounded task summaries and revision/sequence-bound plan registration to the official panel, with native-mode and duplicate/stale regression tests. No task authorization or desktop acceptance; hosted CI pending.

## Current task detail, association and scope approval

Legacy surface/toggle CI 49319198510 and bounded task intake CI 49319733715 passed all eight jobs each. The panel now requests a separately confirmed exact current task brief with revision/link CAS and a bounded projection; other conversations' identity, thread and notes are not returned. Association and exact scope approval use existing trusted local-confirmed services through strict app-only schemas; explicit fresh/owned thread selection, declared checkpoint/evidence/remaining work, stale and forged input rejection. A handoff invalidates prior approval; neither action starts work. Actual SDK fixture and local presenter regression added. New hosted CI pending; revision, acceptance and orphan recovery UI remain open. No desktop or paid model test.

## Confirmed scope revision, evaluation and orphan reconciliation controls

Detail/association/approval CI 49332283852 queued when this independent increment began. Panel now provides full old/new brief confirmation and exact Store snapshot CAS for undispatched scope revisions; preserve prior IDs and approvals as history, require new link and approval. Exact selected runtime can request separately confirmed human acceptance after settlement or orphan cancellation after checking all external writers stopped; neither infers completion nor releases a real reservation. SDK response projections omit nested foreign historical approvals and dependency evaluations. Actual SDK fixture covers revision, stale link rejection, guarded reservation lifecycle and acceptance after opt-out, plus denied orphan cancellation with active work. Existing backend fault-injection tests cover successful orphan cancellation. New CI pending; no actual desktop/model evidence.

Pre-CI review corrected an offline SDK test to use the already bound owned thread rather than rebinding it. Extended the panel SDK workflow with an isolated dependent task, injected failed reservation persistence, exact orphan detail and cancellation after opt-out; rejects forged/repeated cancellation and preserves absence of terminal/acceptance evidence. No production authorization change. Hosted CI pending.

## Explicit settled-outcome archive and dispatch selector guidance

CI 49332671754 failed both assembled bridge jobs (six root jobs passed) at the reused-thread fixture's duplicate bindThread call; corrected successor CI 49332815729 passed all eight jobs, including the actual panel SDK revision/evaluation and fault-injected orphan cancellation. Archive now requires distinct local confirmation of the selected observed conversation, exact task/revision/link, existing accepted/failed/cancelled outcome and summary, with no conflicting reservation; recheck all snapshots under policy -> reservation -> Store locks. Preserve outcome and evidence, do not infer acceptance or touch host conversations. The UI displays the explicit agy_task selector only for an approved selected current association; does not dispatch. New archive regression and actual SDK archived accepted/cancelled dependency workflow pending hosted CI. No real GUI or model test.

## Joint panel and configured bridge governance workflow

CI 49332283852 and 49333322853 passed all eight jobs each. The configured integration now also drives an independent assembled panel SDK process against the same isolated persistent state. Plan and approve in one observed conversation, hand off before dispatch to another, reject foreign owned thread and stale approval, require fresh local approval, execute through the configured hook/bridge, inspect exact terminal evidence through the panel, then accept and archive after switching native and opting out. No direct Store writes or manual lifecycle calls in the new joint scenario. Local consent and App Server remain offline fixtures; no real Antigravity GUI or paid model. Hosted CI pending; AGY-004 remains active.

Joint CI 49345145419 Ubuntu assembled integration reached successful handoff execution but failed on the test's foreign-owner lookup: the authoritative owned() deliberately throws on foreign ownership. Assert that rejection rather than expecting a false return. No production change; successor CI pending.

- Joint workflow CI 49345374485 passed 8/8. Freeze governed task selected profile and record exact thread configuration response provenance, separate from unknown actual inference; local Store and joint SDK tests pending CI. No P4 acceptance.

- Governed task provenance retains bounded exact turn-correlated service reroute evidence without changing selected profile or claiming actual inference; tests for early, foreign, stale and persisted observations. Prior configuration provenance CI 49357884528 passed 8/8; new CI pending.

- Accept AGY-004 offline at a2bd8014 / CI 49370283041 (8/8); activate AGY-005 and add audited derived-lock capture/validation and regression fixture. No pinned derived lock, installation or real host acceptance yet; new CI pending.

- Pin exact audited derived lock captured in successful Ubuntu job 151984372542 / run 49382416590, verify bytes at assembly and use npm ci directly. Add Windows dependency install and panel build checks; cross-platform CI pending, not install acceptance.

- Verify all eight derived lock capture jobs; add staged Windows native exe resolver (no shell shim), deferred resolution, Windows PATH casing, and isolated actual pinned Codex initialize/exit CI smoke. New CI pending, no real host or inference claim.

- Verify pinned lock and actual Windows Codex initialize/exit CI (both 8/8); implement staged manual-folder install/update/archive-uninstall/rollback with exact ownership and state separation. Synthetic lifecycle tests added; current CI and actual versioned package integration pending.

- Fix installer state overlap check for nonexistent leaves under realpath aliases; protect explicit task store override and add alias regression. CI pending.

- Build explicit 0.3.0-preview.1 uninstalled candidate with deterministic ZIP and checksum; add actual extracted candidate lifecycle and configured entrypoint CI on Windows/macOS/Linux. No release or desktop claim; CI pending.

- Verify canonical installer CI 8/8 and deterministic package job; correct extracted SDK denial assertion, add actual installed native hook check and short host smoke instructions. Latest candidate CI pending.

## 0.3.0-preview.2 (development)
- Register post-delivery Windows confirmation and guided panel regressions; preserve preview.1 and its evidence.
- Visible WinForms launcher, native HWND and screen check, 35 s independent prompt deadline, request-scoped cancellation, 50 s panel service / 55 s client deadline, redacted phase diagnostics; no scope or authorization relaxation.

- Preview.2: guided bilingual sidebar, local conversation filtering, exact receipt-based selection retention, invalidated execution snapshots, collapsed optional governance and no-inference Windows upgrade/rollback smoke guide.

- Preview.2 offline candidate validated in CI 50066090195, exact artifact 17121748382; prior preview.1 preserved and exact-byte cross-version upgrade/rollback verified. Real Windows desktop confirmation remains required before release acceptance.

## 0.3.0-preview.3 candidate

- Fix immediate failure before a sidebar request reaches the host in Chromium. Browser timers now run with their correct receiver. An exception while starting a request releases its pending state so users can retry. Existing approval and session checks are unchanged.

## 0.3.0-preview.4 candidate

- Add a full-width Plugins view alongside the compact conversation sidebar. Combine session and catalog reads under explicit consent. Allow separate catalog retries without clearing the selected conversation. Preserve independent configuration and execution guards.
