# AGY Codex Research — guarded development build

This is a development assembly, not a released installable preview. The target is native Gemini and optional Gemini planning/analysis + Codex execution in the same Antigravity conversation. Native is the default. The actual desktop has not yet been verified. Node.js 20+ and an authenticated Codex CLI must be available to the host.

The assembled package uses the guarded Node MCP entry and registered conversation hooks. Only explicitly enabled, host-observed conversations can start work, and follow-ups require exact owned thread IDs. Worktrees, thread enumeration, compaction, direct model approval and the upstream Codex subagent are unavailable in this development build. Do not use raw Codex CLI or another agent to bypass a denial. Mode disable is not cancellation. Workspace exclusion applies to cooperating plugin processes, not external or native writers.

New Codex dispatch requires an explicit user-selected model and reasoning effort; legacy unset profiles deny new work. The model cannot override the choice. Native codex_review is unavailable because its effective model/effort has not been verified; use an explicitly scoped fresh read-only codex_run for engineering review. The panel now provides explicit model and effort selection with local user confirmation; each save revalidates the actual catalog and the selected conversation revision. The intermediate development build remains pending offline and real desktop validation.

The legacy research ledger is not yet the completed optional governance feature. No automatic activation, no assumed existing-thread import, no release claim. See the extension repository task register and acceptance document for current evidence and remaining gates. Do not install into a production profile until a versioned candidate and smoke-test instructions are provided.

The original upstream README is preserved as UPSTREAM-README.md for attribution and reference only; its invocation, approval and worktree examples do not apply to this guarded assembly. See LICENSE, NOTICE, RESEARCH-LICENSE and RESEARCH-THIRD-PARTY.md.

Development panel: after regenerating the derived dependency lock and running `npm ci --ignore-scripts` in the assembled package, run `npm run build:panel`. The Antigravity App side panel (2.34+) requires explicit observed-conversation selection and local Windows confirmation. POSIX/headless requests currently fail closed. This is not a release or installation acceptance.
