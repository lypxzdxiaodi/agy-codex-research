# AGY Codex Research — 0.3.0-preview.11 candidate

After restart, select the affected conversation and check Workspace. Only clear the displayed reservation after verifying all local and remote writers stopped. This keeps thread ownership, ends automatic delivery and never reruns the task. Verify prior outputs before requesting continuation. Older installations without origin records require offline verification. Never delete locks.

## Automatic collaboration (opt in)

In the Antigravity desktop app select an idle hybrid conversation with a saved Codex profile, direct panel access and task governance off. Expand Automatic collaboration. Review the limits before enabling. This authorizes the bundled sidecar to send a short, untrusted result to this same conversation through the host agent API. Each notification can consume planner quota. The plugin never changes the selected model or impersonates the user. Existing delivery modes keep their behavior. Keep Antigravity running.

Default limits are 8 notification attempts, 10 Codex stages, 3 retries following consecutive failed turns and 1500 characters of result data. A stage is one Codex run. Grouping is a planner instruction. The plugin checks stage and wake limits independently. The first exhausted limit stops further automatic work. Notifications confer no new execution permissions. Recent events appear in the panel. Sent means the host accepted a notification, not that model inference succeeded. An interrupted or uncertain turn never resumes automatically. A claimed but unconfirmed message is not resent. The direct reply, pending approval and automated result paths are separate.

Pausing blocks new automatic starts and unclaimed notifications without killing an active command. Resuming within ten minutes can deliver an outstanding completion. Later, inspect the last result manually. To close a plan switch to Economy. Check the last outcome before arming another plan. Approval requests, changes of scope and quota exhaustion require attention. The optional sidecar is for globally installed Antigravity App plugins. CLI and workspace-only plugins cannot run it.

## Planner usage and long runs

Collaboration remains opt-in per conversation. Existing and new hybrid conversations default to Economy. With direct panel access enabled, select a hybrid conversation to switch delivery for subsequent calls. Standard includes detailed reports. Economy waits up to four minutes by default and returns a short report. Background returns an owned ID after dispatch. Keep Antigravity and its MCP bridge open. A command needing local input still requires the normal approval path. Governed and structured starts retain their original report format. A single bridge wait is capped at five minutes.

Use Watch locally to check the selected conversation every 12 seconds while the panel is open. This reads local activity and refreshes local usage at settlement. It does not ask the planner, refresh account limits, authorize tools or schedule new work. Select Last result for a timestamped excerpt of the most recent complete local Codex report. This requires the trusted direct panel setting. The host can read panel metadata. Do not enable direct access on an untrusted host. A missing, oversized or ambiguous history may make a report unavailable. No automatic planner wake-up is promised. Ask the planner to check the returned owned ID for a pending request or further review.

Gemini counts exclude other providers. The cold-input advisory appears after 100,000 input tokens on today's responses reporting zero cache reads. It is a local warning, not a quota or spending limit. For a long chat, start a short new conversation and supply only the necessary goals, constraints and evidence. Explicitly enable that conversation before delegation.

Selecting a listed conversation loads usage. Switch between the full conversation, today and the last seven local calendar days. Refresh usage checks the same ID without dispatch. Account limits are shared and cannot be allocated precisely to a conversation. Missing provider records display a dash. To enable Google quota checks install the official Antigravity CLI with usage --json support and set AGY_RESEARCH_USAGE_BIN to its trusted absolute path if needed. Codex token records require the explicit isolated CODEX_HOME used by the bridge.

Load either conversation list and search by title or ID to inspect the current mode. Refresh after renaming a conversation. A pending setup requires the next matching request. Applied refers to hook settings, not proof of dispatch. Leave governance off for ordinary collaboration and one-time history handoff.

Optional direct panel mode for trusted local hosts only. Put {"directPanelClicks":true} in ~/.agy-codex-research/panel-preferences.json and restart. This allows the host and any client with the UI resource key to read previews and change conversation settings without a native prompt. Check the inline excerpts before clicking share. Command and task approvals remain separate. Remove the setting and restart to restore desktop confirmations.

Open **Existing Gemini chats** to choose an existing local transcript. Verify the opening and ID, select the exact model and effort, then preview the optional one-time handoff or enable without excerpts. Review carefully for secrets. Return to the original workspace conversation for your next actual request within 24 hours. No warm-up message is required. To revoke a pending setup, reload the same picker, select the pending entry and cancel. For an active conversation use native mode in the observed list. The picker cannot import web-only chats or switch host tabs.

This is a local test candidate, not a released or desktop-verified plugin. Only use it after the maintainer identifies the exact accepted candidate commit and artifact. Start with a disposable local workspace and no running research experiments.

Requirements: Antigravity App 2.34+ with MCP Apps, Node.js 20+ and npm, Git, and your existing authenticated official Codex CLI. The host must see Node and Git on PATH. Windows needs a native Codex .exe; if the supported PATH/npm lookup cannot find it, set CODEX_BIN to the absolute executable path before opening Antigravity. No shell shim fallback. Linux/macOS local confirmation requires explicitly setting AGY_RESEARCH_GUI_PYTHON to an absolute trusted Python 3 executable with functioning Tk; verify Tk yourself. Nothing installs a CLI, changes subscriptions, or calls a model automatically.

Extract the verified candidate ZIP into a new trusted directory outside any project. In a terminal in that directory:

    cd plugin
    npm ci --ignore-scripts
    npm run build:panel
    npm audit --omit=dev
    cd ..

Stop on any failure. These steps need npm registry access and install the exact audited lock for the current platform. The ZIP itself contains no node_modules and is not yet ready to load. The optional official validator is agy plugin validate ./plugin. Do not use agy plugin install on top of an existing unrelated codex plugin. Keep the extracted package for later update or rollback.

Close Antigravity, and independently verify its related agent/worker processes and external writers have stopped. The following commands are portable Node commands, not host process detection:

    node install-preview.mjs install ./plugin --host-stopped

### Bind a dedicated Windows CLI

If a normal Antigravity launch loses the dedicated CLI environment, close the host and use this installer with a prepared plugin and an existing, authenticated private home. Replace both example paths. For a first installation use `install` in place of `update`.

    node install-preview.mjs update ./plugin --host-stopped --isolated-codex "C:\LocalTools\Codex\bin\codex.exe" "C:\LocalTools\Codex\home"

Both the bridge and panel receive the native executable as `CODEX_BIN` and the dedicated directory as `CODEX_HOME` and `CODEX_SQLITE_HOME`. Only those paths are copied. Use trusted paths outside the candidate, installed plugin, backups and default desktop home. The installer checks file type and location. Verify the CLI publisher and version separately. Keep using your dedicated launcher if it also cleans inherited credentials or configures other tools.

Updates with this installer preserve the binding unless you supply a new pair. If you move the CLI, pass both new paths during update. Rollback restores the archived configuration exactly. Older installers can lose the binding. Avoid editing the installed files by hand because their digest is checked on update. After restarting, check the model picker or call `codex_models` before resuming work.

For a subsequent verified prepared package use update instead of install. To uninstall or restore a specific archived managed package:

    node install-preview.mjs uninstall --host-stopped
    node install-preview.mjs rollback BACKUP_ID --host-stopped

The installer refuses takeover of an existing unrelated codex plugin, changed managed files, directory links, an overlapping state path, or a locked installation. Backups are outside the documented ~/.gemini/config/plugins/codex discovery directory; the command prints the exact backup ID. Do not bypass checks or delete a lock/state file to recover. Keep the same AGY_RESEARCH_HOME and AGY_RESEARCH_SESSION_HOME across versions. Installer operations never stop Codex, clear the task ledger, or release an uncertain reservation.

On launch, inspect Customizations > Installed and confirm Codex Research and its two MCP servers are discovered. The actual desktop, local confirmation windows, receipt propagation and model behavior still require the final smoke test. No implicit delegation: select the exact observed conversation in the MCP side panel, locally confirm hybrid mode and an actual model/effort choice. Governance is separate and optional. Turning off collaboration prevents new work, not running work; only the explicit owned interrupt path requests interruption. No raw Codex bypass, automatic approvals, worktree dispatch, thread enumeration or guessed thread selection. Native Gemini and external writers are outside plugin exclusion. The original upstream README is attribution/reference only; its raw entrypoint examples do not apply.

Official host docs: https://antigravity.google/docs/plugins/ and https://antigravity.google/docs/build-plugins/. Original upstream MIT LICENSE and NOTICE and extension notices remain in the plugin directory.

## Windows / Antigravity manual gate — no model inference

Use a disposable Git workspace with the already-observed test conversation (e.g. the existing Neon Low test). Do not open or inspect a production research workspace; do not send a model message just to open the panel. CI does not establish desktop evidence.

1. Verify source commit and the downloaded inner ZIP SHA-256 using the published CI record (PowerShell: `Get-FileHash <zip> -Algorithm SHA256`). Prepare dependencies and the panel as above. Close Antigravity only after workers and all external writers have stopped. From the newly extracted, prepared preview.11 directory run `node install-preview.mjs update ./plugin --host-stopped` for an existing managed preview.1, preview.2 or preview.3. Record the printed backup ID; keep the original archive and state paths. If the installer refuses, stop and inspect the reason; never force an overwrite.
2. Open the existing conversation's panel through the host's Plugins/auxiliary panel entry (Overview > Plugins, side panel + or More actions > Plugins, depending on host UI). No Gemini message is needed if the plugin is discovered. Confirm connection status, no initial list or catalog request, native mode default for the observed session, and Chinese/English layout in a narrow panel. Click Load sessions and models. Verify that the trusted prompt describes both scopes. Observe immediate waiting feedback and the actual WinForms window on screen. Confirm its own HWND is visible and inside the working area (the presenter checks Win32 IsWindowVisible and full bounds before enabling approval; the optional panel stage indicates that check, not user consent). Record only sanitized stage and outcome; never capture a real conversation UUID or workspace path.
3. First cancel using the native Cancel button or close X: no list returns, no mutation. Retry and explicitly approve the disposable session listing and model catalog. Verify the list appears and nothing is preselected. Repeat with the sidebar Cancel request button and with no response until the deadline. The native prompt budget is 35 seconds; server 50 seconds, panel 55 seconds, below the observed SDK 60-second timeout. No late approval may be accepted after cancellation reaches the server or the deadline expires. Verify the prompt child closes and retry succeeds. Closing a hidden Antigravity frame may not deliver teardown or visibility events: explicitly cancel before closing; verify the independent deadline bounds any remaining prompt. No additional consent or automatic click for this check.
4. Select the exact existing test conversation by workspace/short ID and expand full identity to verify. Verify models are already loaded. If needed reload the catalog separately (explicit confirmation, no inference); choose a supported model and listed effort and confirm save. Verify revision/selection retained, old owned-thread/reservation/task data marked stale. Enable hybrid with a separate confirmation; restore native through another confirmation. A canceled change should not save. Refresh and reselect before reading old execution or governance data. Compare B if a second disposable observed conversation already exists; do not create another model session for this test. Offline dual-session tests cover B's unchanged state. No inference or task dispatch is necessary.
5. In the collapsed optional governance module, inspect controls and independent toggle; cancel any scope approval. Verify no task is created or started unless separately authorized. Confirm read-only status is advisory, and disabling hybrid never stops ongoing work. Do not run paid inference, use actual command approvals/questions, or start a test task without separate authorization. Existing guarded interruption remains an explicit action in the same conversation, not a raw CLI command from the panel.
6. Record OS, app/Node/Codex versions, source commit, expected/observed visibility and timing outcomes, cancel/retry and configuration results. Stop on missing or off-screen window, duplicate prompt, stale/late mutation, unexpected dispatch, state or data exposure. If needed close host after verifying workers have stopped and run `node install-preview.mjs rollback BACKUP_ID --host-stopped` using the recorded backup ID. Do not delete state, credentials or uncertain reservations. The old artifact remains available. To uninstall managed files without clearing data, use `node install-preview.mjs uninstall --host-stopped`.

Manual acceptance remains open until the operator supplies these actual observations. Hosted CI may run fake presenters plus real SDK and native Codex initialize/exit, but not a real desktop or inference. Host cancellation forwarding, hidden-frame lifecycle, multi-monitor/DPI window checks, real command approvals/questions, real inference, remote SSH, and crash-atomic installation are not established by offline checks.
