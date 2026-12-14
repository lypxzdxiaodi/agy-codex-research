# AGY Codex Research — v0.1.0 (development preview)

Antigravity/Gemini 主控 + Codex 工程执行 + 持久化任务治理。此仓库是对 liizhuoo/codex-antigravity-plugin 0.2.1 的扩展源码，不是完整上游 fork；不需要 Gemini CLI，不使用新的 API key，不复制朋友仓库正文。

**开发状态提醒：** 以下早期 v0.1.0 说明仅用于遗留治理流程参考，不是当前组装版本的安装或使用指导。当前 AGY-002 已接入 guarded bridge 和 Hook；禁止任意历史线程导入、自动审批、worktree 和额外 Codex 子代理。请以 docs/TASK_REGISTER.json、docs/SESSION_MODE.md、docs/ACCEPTANCE.md 和组装后的 README 为准，尚未发布可安装预览。

## 当前可用与边界

- 保留原插件 App Server、线程恢复、审批、调度、worktree、review 等功能（由上游提供，当前未做真实集成验证）。
- 新增独立 MCP governance server，提供 plan/prepare/record/status；CLI 控制 lane/thread 绑定、模型/effort、批准、验收、取消、归档。单项目连续任务编号，local ledger 按 canonical Git 根目录隔离。每项目只允许一个 governed active task。
- 速度档位仅记录 `speedNote`，不透传虚构参数；具体 service tier 在 Codex 本地支持的配置中设置。Gemini 模型在 Antigravity 界面自行选择。当前上游 codex_run schema 未暴露 service tier。
- 不是强制安全边界：原生 codex_run 仍然可单独调用，Skill/Rules 约束属于提示词策略；同一系统用户可以调用 CLI。不会拦截外部 Codex App、其他 Agent、不同 worktree 或不同非 Git 子目录的写入。线程 ID/目录匹配须由用户核对。恢复历史线程的权限以 Codex 自身实际配置为准。仅对本机同一 ledger 路径内的同一 canonical 根做锁定。
- 不自动发现 Antigravity 对话 ID；用户选择 lane。没有后台执行守护进程，没有真实 Codex/Antigravity E2E，Windows 启动方式待实机验证。

## 开发者：先测试，不安装

需要 Node.js >=20、Git。扩展无 npm 运行依赖。

```sh
npm test
```

本地获取并检查上游（检查 commit、LICENSE、NOTICE、依赖及脚本后再执行）：

```sh
git clone https://github.com/liizhuoo/codex-antigravity-plugin.git upstream-codex
node scripts/assemble.mjs upstream-codex dist/codex
```

仅允许已知上游版本 0.2.1；输出 `RESEARCH-BUILD.json` 记录 commit 和 dirty 状态。有 Git 元数据时要求干净工作树。版本门禁不是供应链安全验证：公开仓库可能变化，首次克隆后应审核并固定 commit SHA。Windows 可加 `--windows` 生成 Node 直启配置（跳过原 POSIX launcher，确保 Node/Codex 在 PATH；未实机验证）。不会覆盖现有目录。不要将 `dist/`、真实线程或日志提交 GitHub。

```sh
cd dist/codex
npm ci
npm test
```

上游 npm test 在能联网安装依赖的机器运行；真实 E2E 会消耗 Codex 额度，单独人工启动。先用临时 Git 仓库验证，不要使用正式科研目录。

## 安装（仅在完成验证后）

依据上游公开说明，全局插件路径为 `~/.gemini/config/plugins/codex`。先退出 Antigravity，备份原插件到插件扫描目录之外，确认目标不存在，再将组装且安装依赖的 `dist/codex` 整体复制到该目录。不要同时安装同名上游插件。启动 Antigravity，确认原 codex 工具与 research 工具均出现；旧会话若未加载新工具，尝试重载/重启而不是删除历史。远程 SSH 时，需要在实际执行 MCP 的主机安装并使用该主机的路径/认证。

## 使用（人工控制）

以下命令从本扩展源码根执行；安装后也可用 `node /path/to/codex/research-governance/cli.mjs ...`。将 `/absolute/project` 替换为实际绝对路径。Windows PowerShell 请按其参数引用规则传递 JSON。`AGY_RESEARCH_HOME` 可设为绝对路径，但 CLI 和 MCP 必须一致；默认 `~/.agy-codex-research`。不要同步此目录到 GitHub。

```sh
node src/cli.mjs status /absolute/project
node src/cli.mjs profile /absolute/project main '{"model":"YOUR_SUPPORTED_MODEL_ID","effort":"high","speedNote":"use local Codex service tier"}'
node src/cli.mjs bind /absolute/project main YOUR_EXISTING_THREAD_ID
```

先用原 bridge 的 `codex_models`/`codex_threads` 验证 model 和 thread。新会话可跳过 bind；成功返回 thread ID 后自动记录。使用同一个 Codex thread 时先停止其他客户端对其执行 turn。不要指定未验证的 model ID；不设置则沿用 Codex 默认。历史 thread 的 model/effort 是否可改取决于上游行为。

在现有 Antigravity 会话输入：

> 启用 research-delegate，项目路径为……，lane 为 main。你负责需求分析、方案规划、结果解释，Codex 负责代码检查、实现与测试。先登记任务，不要自行改代码或执行批准。

Gemini 登记后，将实际任务 ID 替换下面的 `1`：

```sh
node src/cli.mjs approve /absolute/project 1
```

告诉 Gemini 已批准，执行并记录后，检查结果再选择：

```sh
node src/cli.mjs accept /absolute/project 1
node src/cli.mjs archive /absolute/project 1 'Verified checks; next task ...'
```

失败/不确定：先确认 Codex 及其子进程确已结束，核查真实工作区/线程，然后人工执行 `node src/cli.mjs cancel /absolute/project 1 'Confirmed stopped and reconciled; reason ...'`。未确定停止前不要取消。取消不是终止进程。已失败的任务可 archive。不能自动重派发；修正建立新任务。若 crash 遗留 `.lock`，关闭所有该 ledger 的进程并备份后人工检查、删除对应锁；不要自动清理锁。结果和备注限长，存 artifact 路径而非整个日志，不存密钥或认证信息。

## 状态机

planned -> approved -> dispatching -> running -> completed -> accepted -> archived。执行过程中可标记 uncertain/failed；人工核实后取消或归档。prepare 返回参数但不会执行；调用原 bridge 后需要 record，两个 MCP 工具之间没有原子性。故 transport failure 保留锁定状态，必须核对。台账 evidence 是 Agent 报告，非自动验证。

## 开发路线

P1：获取精确 upstream commit、实测 Windows/Linux/SSH 和旧会话恢复，验证 plugin schema、权限和真实 MCP；P2：把 dispatch+record 放到一个受控 MCP proxy，持久化 turn ID 和恢复日志，服务端强制策略、精确模型/速率选择；P3：会话交接/归档导出、任务与实验进程分离、工作区锁扩展、GUI/更便利授权。先验证再发 release。详见 docs/ACCEPTANCE.md。

来源及许可证：THIRD_PARTY.md。该项目暂为开发预览，不代表已发布、安装或通过真实客户端验证。
