# AGY Codex Research — development source

Antigravity 同一会话内原生 Gemini / Gemini 规划分析 + Codex 执行可切换。默认原生；任务治理独立可选。当前尚未发布可安装预览，不要安装到正式科研环境。

Use [the development register](docs/TASK_REGISTER.json) for the current gate, [session contract](docs/SESSION_MODE.md), [governance contract](docs/TASK_GOVERNANCE.md), [acceptance](docs/ACCEPTANCE.md) and [roadmap](docs/DEVELOPMENT_ROADMAP.md). The assembled README describes the supported development surface. The legacy developer CLI and MCP fixture in source are not shipped or supported runtime authorization paths. Do not use them on a live guarded ledger.

## Developer checks only

Node.js 20+ and Git are required. Run `npm test` from the source checkout. The reviewed upstream pin is recorded in upstream-lock.json. Assemble into a new directory with `node scripts/assemble.mjs`, inspect the output and follow the repository CI workflow for pinned dependency installation (`npm ci --ignore-scripts`), offline panel build and fake-Codex tests. Never run paid upstream E2E without explicit approval. No real projects, credentials or ledger files in tests or Git.

The guarded bridge requires an observed conversation, explicit hybrid mode, locally selected model/effort and exact owned thread. Turning off hybrid does not stop existing work. Optional governance is not a substitute for runtime authorization or sandbox enforcement. Worktree dispatch, enumeration, automatic approval, raw Codex fallback and arbitrary thread import are unavailable. Workspace exclusion covers cooperating plugin processes only. Real desktop smoke and packaging gates remain outstanding.

Sources and notices: [THIRD_PARTY.md](THIRD_PARTY.md), LICENSE and preserved upstream LICENSE/NOTICE.
