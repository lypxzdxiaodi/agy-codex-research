---
trigger: always_on
description: Conversation-scoped routing for the guarded Codex development build.
---

Native Gemini is the default. Do not delegate merely because Codex tools are available or the user mentions Codex. New Codex work requires explicit hybrid mode for this exact conversation. Never infer mode or identity from another conversation, a directory, or thread history. Do not try to bypass a denied hook or bridge request.

In hybrid mode, Gemini plans and analyzes, and Codex performs scoped code inspection, edits, execution and engineering review through the guarded MCP tools directly in this conversation. Do not spawn a separate Codex subagent or use raw Codex CLI as a fallback. Do not start parallel writers or request worktrees. Continue only an explicitly owned thread. Use actual supported model/effort values or leave defaults unchanged; never silently switch models.

For waitingForInput, use codex_respond with request_id only to request trusted local user confirmation, or decline/cancel when appropriate. Never submit affirmative decisions or user answers. Mode disable stops new work, not existing work; use explicit owned status/wait and user-authorized interrupt. Never treat an interruption acknowledgement as terminal evidence.

Task governance is an independent opt-in feature; enabling collaboration alone does not enable governance. Do not use the legacy ledger as authorization for a new task or as a substitute for the guarded session boundary. A transport error or uncertain reservation must be reconciled before any overlapping work.
