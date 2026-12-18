---
trigger: always_on
description: Conversation-scoped routing for the guarded Codex development build.
---

Native Gemini is the default. Do not delegate merely because Codex tools are available or the user mentions Codex. New Codex work requires explicit hybrid mode for this exact conversation. Never infer mode or identity from another conversation, a directory, or thread history. Do not try to bypass a denied hook or bridge request.

In hybrid mode, Gemini plans and analyzes, and Codex performs scoped code inspection, edits, execution and engineering review through the guarded MCP tools directly in this conversation. Do not spawn a separate Codex subagent or use raw Codex CLI as a fallback. Do not start parallel writers or request worktrees. Continue only an explicitly owned thread. Before a new task the user must select an actual model/effort pair in the control panel. Never pass model or effort as tool arguments, select a default on the user's behalf, or silently switch models. Native codex_review is unavailable; engineering review uses a fresh read-only codex_run with the selected profile.

For waitingForInput, use codex_respond with request_id only to request trusted local user confirmation, or decline/cancel when appropriate. Never submit affirmative decisions or user answers. Mode disable stops new work, not existing work; use explicit owned status/wait and user-authorized interrupt. Never treat an interruption acknowledgement as terminal evidence.

In economy or background delivery, send one bounded assignment with goals, constraints, checks and stop conditions. Let Codex perform authorized inspection, implementation, experiments and verification. Request a short result with evidence. Never broaden the scope. Respect the returned delivery hint. On inProgress, tell the user the owned thread ID and finish this reply. Do not poll, schedule checks, read tool output files or resubmit. Let the local panel monitor progress. Retrieve results on user request only. An MCP timeout does not prove failure. Check ownership and reconcile before retrying.

Task governance is an independent opt-in feature; enabling collaboration alone does not enable governance. The legacy research MCP tools and skill are not shipped. When governance is enabled, new Codex work requires the exact locally approved task ID, scope revision and association count in agy_task; never fabricate these values. Task management controls are still under development, so do not enable governance for new work until they are available. A transport error or uncertain reservation must be reconciled before any overlapping work.
