# First installable preview — release gates

The user's primary requirement is an opt-in toggle in each existing Antigravity conversation. Two conversations in the same workspace must remain independent. Default native, no implicit delegation; switch off without killing work; switch on resumes the explicitly bound thread. Keep engineering governance orthogonal. Gemini owns planning/interpretation, Codex owns technical execution. Preserve both subscriptions using official clients.

## Stages (advance only on evidence)

The current work item, dependencies, verified evidence, and exact recovery point are maintained only in [TASK_REGISTER.json](TASK_REGISTER.json). Roadmap stage labels are not task IDs. See [TASK_GOVERNANCE.md](TASK_GOVERNANCE.md) for the optional runtime task management feature.
- P1: exact upstream pin and local assembly; root tests and real assembled upstream fake-Codex integration tests on CI.
- P2: register conversation hooks and add session-scoped backend authorization. Gate both lazy and eager calls; reject missing, mismatched or stale context, even if hook fails. Do not use most-recent-conversation as identity. Keep native operations unaffected. Protect in-flight work and prevent concurrent writers.
- P3: official MCP Apps side panel (App >=2.34): explicit observed conversation selection if host cannot supply current ID, native/hybrid switch, persistence, real model/effort choices, thread binding and statuses. UI-only mutations cannot be silently performed by the model; local confirmation or scoped capability. Use official SDK, offline-bundled assets, no remote scripts. Test actual MCP resource/tool contract. Use Antigravity's own model selection for Gemini. No made-up model IDs or service-tier controls.
- P4: implement optional runtime task register, dependency checks, revision-bound approvals, session handoff, and migration from the existing ledger. Task governance remains independent of native/hybrid mode; do not require a separate chat. Then provide user-friendly install/update/uninstall for Windows and POSIX. Verify actual App Server executable on Windows; avoid .cmd spawn assumptions. Test native -> hybrid -> native -> hybrid across two same-directory conversations and restart, thread reuse, stale UI, no fallback or duplicate dispatch, approvals and error recovery. Preserve upstream notices. Build reproducible ZIP or plugin directory, provide install instructions and documented rollback.
- P5: real user-side Antigravity smoke test remains required; cannot claim it passed without access. When all automatable gates pass, provide a clearly labeled first testable preview, commit/tag, artifact, CI links, known limits and short smoke test. Never report fake tests as real model or real desktop tests.

## Repository policy
Use current main as source, verify head, avoid force push, keep coherent reversible commits. Inspect CI logs and fix failures, not disable tests. Never publish secrets or user project contents, modify unrelated repositories, invoke paid models without approval, or copy the friend's non-licensed templates verbatim. If authorization, dependencies or host access block progress, document the blocker. Do not claim readiness merely from completing a plan.

Official references: https://antigravity.google/docs/build-plugins/ ; https://antigravity.google/docs/hooks/ ; https://antigravity.google/docs/mcp-apps/ ; https://developers.openai.com/codex/app-server .

## Post-delivery Preview.2 gate (Windows regression)
- AGY-007: bounded local confirmation and cancellation, sanitized diagnostics, real SDK regression. No GUI acceptance from headless CI.
- AGY-008: explicit bilingual three-step panel, identity/revision receipt checks and stale runtime snapshots, independent optional governance.
- AGY-009: reproducible new package, exact delivered preview.1 baseline upgrade/rollback with state preservation, current hosted matrix evidence, manual Windows Antigravity no-inference smoke. Record candidate eligibility for disposable testing separately from the open real-desktop gate. Preserve all previous artifact identifiers.
