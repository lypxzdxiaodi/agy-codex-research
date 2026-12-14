# AGY Codex Research — 0.3.0-preview.1 candidate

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

For a subsequent verified prepared package use update instead of install. To uninstall or restore a specific archived managed package:

    node install-preview.mjs uninstall --host-stopped
    node install-preview.mjs rollback BACKUP_ID --host-stopped

The installer refuses takeover of an existing unrelated codex plugin, changed managed files, directory links, an overlapping state path, or a locked installation. Backups are outside the documented ~/.gemini/config/plugins/codex discovery directory; the command prints the exact backup ID. Do not bypass checks or delete a lock/state file to recover. Keep the same AGY_RESEARCH_HOME and AGY_RESEARCH_SESSION_HOME across versions. Installer operations never stop Codex, clear the task ledger, or release an uncertain reservation.

On launch, inspect Customizations > Installed and confirm Codex Research and its two MCP servers are discovered. The actual desktop, local confirmation windows, receipt propagation and model behavior still require the final smoke test. No implicit delegation: select the exact observed conversation in the MCP side panel, locally confirm hybrid mode and an actual model/effort choice. Governance is separate and optional. Turning off collaboration prevents new work, not running work; only the explicit owned interrupt path requests interruption. No raw Codex bypass, automatic approvals, worktree dispatch, thread enumeration or guessed thread selection. Native Gemini and external writers are outside plugin exclusion. The original upstream README is attribution/reference only; its raw entrypoint examples do not apply.

Official host docs: https://antigravity.google/docs/plugins/ and https://antigravity.google/docs/build-plugins/. Original upstream MIT LICENSE and NOTICE and extension notices remain in the plugin directory.
