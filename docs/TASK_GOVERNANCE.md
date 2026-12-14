# Task governance contract (planned runtime feature)

Reference design: ssh555/ai-agent-project-template at 30091bfdd456109d318c60481b9120af077c3fe9, reviewed 2026-12-11. The design below is independently authored for this plugin; no upstream template files are copied.

## Separate engineering facts from session history

The project route expresses desired outcomes and dependency order. A local task register owns task identity, scope, priority, prerequisites, approval state, current checkpoint and evidence. A session index owns actual host conversation and Codex thread associations. A task may span multiple sessions, and a session may handle sequential tasks; neither identifier is derived from the other. The native/hybrid switch never advances a task, cancels running work, or changes authorization.

## Intake and scope

Classify each incoming request as continuation within the approved scope, a scope change, an independent task, or a candidate lacking a decision. Reuse the existing task ID for continuation. Record dependency IDs, in/out of scope, acceptance criteria, allowed operations and explicit stop conditions. Scope changes require fresh approval of the changed requirements and invalidate obsolete dispatch reservations. Independent tasks receive their own stable ID. Optional governance must not force the user to open a second Antigravity conversation; task management is a role, not a mandatory new chat.

## Runtime gate and handoff

Extend the existing local Store rather than creating a competing task ledger. Introduce a versioned schema and a reversible migration for v1 records; do not label legacy tasks approved under new criteria without evidence. Reject circular/missing dependencies and dispatch before required predecessors are accepted. An archived task satisfies a dependency only if its historical accepted result still applies. A cancelled/failed/uncertain task cannot satisfy it. Record approval scope and revision; plan registration is not permission to run, commit, deploy or release. Keep existing manual approval and project write exclusion. Every stage transition needs evidence appropriate to that stage, not just successful command execution. Session continuation records actual thread identity, actual work, failed/unrun checks, remaining approvals, and exact resume point; archiving a conversation does not imply task acceptance. Preserve history when switching modes or recovering. Record suggested model separately from observed actual model and its source; unknown is valid. No credentials, raw transcripts, or personal routing configuration in public project files.

## Runtime acceptance (AGY-004, not implemented yet)

- Existing v1 data migrates without discarding IDs, evidence or thread bindings.
- Reject duplicate dispatch, missing/cyclic dependency and dispatch before dependency acceptance; preserve failed, cancelled and archived outcomes.
- Scope revision invalidates prior approval; stopping/restarting a session cannot fabricate a completed stage.
- Native and hybrid modes both support optional task management, independently of Codex delegation.
- Task manager cannot self-authorize execution or silently create/change a host conversation.
- Session handoff contains an evidence-backed next checkpoint and does not leak private data.
- UI presents route and task status from the authoritative store, not model-generated status. Tests cover rejection paths and recovery; actual host test remains separate.

## Initial v2 local Store and dependency gate

P3 offline CI 49252395776 passed 8/8; real Windows/POSIX GUI and Antigravity smoke remain outstanding. AGY-004 is active. The existing Store now reads v1 as a v2 projection, preserving original task fields, evidence, IDs, lanes and threads; it never infers current-revision approval or acceptance from historical outcomes. The first successful write saves the exact original bytes beside the ledger as .v1.bak; an existing different backup blocks migration. A read or denied operation does not rewrite v1. Restore is an explicit offline operator procedure only after stopping all writers and preserving any new v2 history; never automatically overwrite new history. New tasks may reference existing task IDs; graph validation rejects missing, duplicate and cyclic dependencies. Dispatch and acceptance require the current revision approval and accepted predecessor results; archived predecessors count only with current-revision accepted outcome. Historical approved tasks need fresh explicit CLI approval; historical accepted tasks do not satisfy a v2 dependency. This is the first increment only: scope editing/revision invalidation, full intake criteria, trusted session/thread handoff, guarded integration, optional UI and real host evidence remain open. Existing MCP tools are not yet the final governance surface. New hosted CI pending.

## Scope intake and pre-dispatch revision

Initial v2 migration CI 49252862020 passed all eight jobs. The Store now accepts explicit out-of-scope, allowed-operations and stop-condition text (all three or none for legacy intake), preserves a prior scope and its approval in revision history, requires an exact expected revision to edit, and invalidates approval/acceptance on successful scope change. Revised tasks require the explicit reviewed revision for approval and acceptance. The local development CLI supports `revise CWD ID REVISION JSON`, `approve CWD ID REVISION`, and `accept CWD ID REVISION`. Only undispatched planned/approved tasks can be revised; after dispatch reconcile and register a follow-up rather than clear execution history. Dependency graph validation remains atomic. Text is not a sandbox or execution authorization; the staged legacy MCP surface has not been expanded. Trusted session association, opt-in, confirmation and actual guarded dispatch remain open. New CI pending.

## Staged conversation association and independent opt-in

Scope revision CI 49262872925 passed all eight jobs. The internal governance preference defaults off and changes only by exact observed-policy CAS and local confirmation; it never changes native/hybrid mode or releases work. The staged association service derives workspace from the observed hook state, not arbitrary supplied cwd, and checks any selected thread against persistent bridge ownership. A different conversation cannot inherit another conversation's thread. It refuses retroactive association with an active reservation or an already dispatched legacy task. Each link preserves exact task revision, conversation, optional owned thread, mode, checkpoint and locally confirmed declared notes; those notes do not constitute execution evidence, and no task approval/status or ownership is changed. Recheck policy, canonical workspace, task snapshot and link count after confirmation. Scope revisions retain historical links, which cannot authorize the new revision. These helpers are not exposed by MCP/UI until trusted dispatch/lifecycle and real presenter integration are ready. Hosted CI pending.

The association implementation now holds the same policy lock through the Store transaction using a read-only lock callback, avoiding a second policy write after the task ledger commits. Windows and opt-in POSIX Tk presenters support separate governance-toggle and association decisions (not command approval). Local process-boundary fixture coverage added; real GUI remains untested. No MCP or UI exposure yet; both association and presenter increments await CI.

## Staged local scope approval

The association increment passed 8/8 in CI 49263263122. A new separate local confirmation authorizes an exact complete task scope, task revision and current association index. It verifies the observed conversation and owned thread, displays scope/criteria/dependencies, and rechecks policy, task snapshot and link after the dialog. Handoff supersedes any previous approval, retains it in the link history, and returns the task to planned. Old approvals cannot transfer. The trusted approval source is distinct from legacy CLI approval; legacy prepare and accept reject it. Dedicated Windows/Tk decisions are distinct from command approval. This does not start a turn, release a reservation, enforce scope text as a sandbox, or accept execution evidence. Guarded runtime admission and trusted acceptance still required, no new MCP tools exposed. Hosted CI pending.
