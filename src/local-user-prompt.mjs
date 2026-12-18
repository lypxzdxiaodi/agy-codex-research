// A local desktop presenter, not a model tool or a proof of OS-user isolation.
import { runPromptProcess } from './prompt-process.mjs';
import { InteractionError, PROMPT_MS } from './interaction-budget.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const COMMAND = 'item/commandExecution/requestApproval';
const QUESTION = 'item/tool/requestUserInput';
const fail = () => { throw Error('Local user confirmation unavailable.'); };
const plain = (v, max = 4000) => typeof v === 'string' && v.length > 0 && v.length <= max;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const key = v => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,128}$/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);

// Build the prompt from trusted App Server data, never model-proposed answers.
// Initially support only ordinary one-shot command approvals and explicit
// question answers. Network, extra permissions, policy amendments, and file
// changes without a verified complete change preview require separate UI.
export function userPrompt(record, requestId) {
  const p = record.params, s = record.agyScope;
  if (!object(p) || !s || !plain(requestId, 512)) fail();
  const base = { requestId, conversationId: s.conversationId, threadId: record.threadId, turnId: s.turnId, method: record.method, request: structuredClone(p) };
  if (Buffer.byteLength(JSON.stringify(base)) > 16384) fail();
  if (record.method === COMMAND) {
    if (!plain(p.command, 8192) || !plain(p.cwd, 4096) || p.networkApprovalContext != null ||
        p.additionalPermissions != null || p.proposedExecpolicyAmendment != null || p.proposedNetworkPolicyAmendments != null ||
        (p.availableDecisions != null && (!Array.isArray(p.availableDecisions) || !p.availableDecisions.includes('accept')))) fail();
    return { ...base, kind: 'command' };
  }
  if (record.method !== QUESTION || !Array.isArray(p.questions) || p.questions.length < 1 || p.questions.length > 3) fail();
  const ids = new Set();
  for (const q of p.questions) {
    if (!object(q) || !key(q.id) || ids.has(q.id) || q.isSecret === true || !plain(q.question) ||
        (q.options != null && (!Array.isArray(q.options) || q.options.length > 16 ||
          q.options.some(o => !object(o) || !plain(o.label, 512)) || new Set(q.options.map(o => o.label)).size !== q.options.length)) ||
        (!q.options?.length && q.isOther !== true)) fail();
    ids.add(q.id);
  }
  return { ...base, kind: 'question' };
}

export function userResponse(prompt, result) {
  if (!object(result)) fail();
  if (prompt.kind === 'command') {
    if (Object.keys(result).length !== 1 || result.decision !== 'accept') fail();
    return { decision: 'accept' };
  }
  if (prompt.kind !== 'question' || Object.keys(result).length !== 1 || !object(result.answers)) fail();
  const qs = prompt.request.questions;
  if (Object.keys(result.answers).length !== qs.length) fail();
  const entries = qs.map(q => {
    if (!Object.hasOwn(result.answers, q.id)) fail();
    const a = result.answers[q.id];
    if (!plain(a) || (q.isOther !== true && !q.options?.some(o => o.label === a))) fail();
    return [q.id, a];
  });
  return { answers: Object.fromEntries(entries) };
}

// Recovery is not an approval of execution: it acknowledges that the
// local operator verified all remaining writers have stopped.
export function recoveryPrompt(scope) {
  const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
  const id = v => plain(v, 512) && !/[\s\0]/.test(v);
  const absolute = v => plain(v, 4096) && path.isAbsolute(v) && !/[\r\n\0]/.test(v);
  const w = scope?.workspace;
  if (!object(scope) || !uuid(scope.conversationId) || !uuid(scope.reservationId) ||
      !uuid(scope.generation) || !id(scope.threadId) || !id(scope.turnId) ||
      !object(w) || !absolute(w.root) || !absolute(w.cwd) ||
      !(w.commonDir === null || absolute(w.commonDir)) ||
      !['completed', 'failed', 'interrupted'].includes(scope.status) ||
      scope.requiresExternalWritersStopped !== true) fail();
  const prompt = { kind: 'recovery', conversationId: scope.conversationId,
    reservationId: scope.reservationId, threadId: scope.threadId, turnId: scope.turnId,
    generation: scope.generation, status: scope.status,
    workspace: { root: w.root, cwd: w.cwd, commonDir: w.commonDir },
    requiresExternalWritersStopped: true };
  if (Buffer.byteLength(JSON.stringify(prompt)) > 16384) fail();
  return prompt;
}

export function recoveryResponse(result) {
  if (!object(result) || Object.keys(result).length !== 1 || result.decision !== 'release') fail();
  return true;
}

// Constant script: no request text is interpolated into executable code or
// passed as a command-line argument. The child receives JSON on its own stdin.
// Only an explicit click emits a response; close/cancel/timeout emits none.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (-not [Environment]::UserInteractive) { exit 3 }
Add-Type -Namespace Agy -Name Native -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsWindowVisible(System.IntPtr hWnd);'
$p = [Console]::In.ReadToEnd() | ConvertFrom-Json
$f = New-Object Windows.Forms.Form
$f.Text = 'AGY Codex - explicit local user confirmation'
$area = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$f.Width = [Math]::Min(850, $area.Width); $f.Height = [Math]::Min(680, $area.Height); $f.StartPosition = 'CenterScreen'
$f.TopMost = $true
$details = New-Object Windows.Forms.TextBox
$details.Multiline = $true; $details.ReadOnly = $true
$details.ScrollBars = 'Both'; $details.WordWrap = $false; $details.Dock = 'Fill'
$details.Text = $p.display
$bottom = New-Object Windows.Forms.Panel
$bottom.Dock = 'Bottom'; $bottom.Height = 115
$label = New-Object Windows.Forms.Label
$label.Dock = 'Top'; $label.Height = 34
$answer = New-Object Windows.Forms.TextBox
$answer.Dock = 'Top'; $answer.Multiline = $true; $answer.Height = 40
$answer.Visible = ($p.kind -eq 'question')
if ($p.kind -eq 'question') {
  $label.Text = 'Type JSON mapping each question id to your own answer string. Review all details before submitting.'
} else {
  if ($p.kind -eq 'recovery') {
    $label.Text = 'Release only after you personally verified that all descendant and external writers have stopped. This does not stop any process.'
  } elseif ($p.kind -eq 'panel-access') {
    $label.Text = if ($p.includeModels) { 'Share observed sessions, workspaces and the Codex model catalog with this panel. No task starts.' } else { 'Allow this client to view observed conversations and their workspaces. Data may be visible to the model or host logs.' }
  } elseif ($p.kind -eq 'panel-models') {
    $label.Text = 'Read available Codex models and reasoning efforts. Does not start a task. Data may be visible to the model or host logs.'
  } elseif ($p.kind -eq 'panel-thread-status') {
    $label.Text = 'Read advisory stored status for this exact owned thread. No resume or release. Data may be visible to the model or host logs.'
  } elseif ($p.kind -eq 'panel-model-preference') {
    $label.Text = 'Confirm the exact conversation, Codex model and effort for future work only. No task is started.'
  } elseif ($p.kind -eq 'panel-mode') {
    $label.Text = 'Confirm the exact conversation and requested mode below. Disabling does not stop existing work.'
  } elseif ($p.kind -eq 'governance-opt-in') {
    $label.Text = 'Change optional task governance for this exact conversation only. No execution approval, start or stop.'
  } elseif ($p.kind -eq 'governance-list') {
    $label.Text = 'Show bounded summaries of tasks in this exact observed project. Data may be visible to the model or host logs.'
  } elseif ($p.kind -eq 'governance-detail') {
    $label.Text = 'Show the exact current task brief and selected conversation checkpoint. Data may be visible to the model or host logs.'
  } elseif ($p.kind -eq 'governance-plan') {
    $label.Text = 'Register this exact planned scope only. No task association, approval, execution or acceptance.'
  } elseif ($p.kind -eq 'governance-revise') {
    $label.Text = 'Review both scopes. This revises an undispatched task only, supersedes prior approval, and does not start work.'
  } elseif ($p.kind -eq 'governance-link') {
    $label.Text = 'Associate this exact task and conversation. Notes are declarations, not verified execution evidence. No thread transfer or execution approval.'
  } elseif ($p.kind -eq 'governance-approve-task') {
    $label.Text = 'Approve this exact task scope and association only. No task is started, no command is approved, and no results are accepted.'
  } elseif ($p.kind -eq 'governance-orphan-cancel') {
    $label.Text = 'Cancel this orphan intent only after personally verifying all descendant and external writers stopped. No process is stopped, no terminal result is inferred.'
  } elseif ($p.kind -eq 'governance-archive') {
    $label.Text = 'Archive this exact settled task with its existing outcome. No acceptance or change to host conversations.'
  } elseif ($p.kind -eq 'governance-accept-task') {
    $label.Text = 'Personally verify all required checks and the displayed evaluation. Terminal completion alone is not acceptance.'
  } else {
    $label.Text = 'Review the complete command and context. Approve only this single execution; no session grant.'
  }
}
$buttons = New-Object Windows.Forms.FlowLayoutPanel
$buttons.Dock = 'Bottom'; $buttons.Height = 34
$cancel = New-Object Windows.Forms.Button
$cancel.Text = 'Cancel'; $cancel.DialogResult = 'Cancel'
$ok = New-Object Windows.Forms.Button
$ok.AutoSize = $true
if ($p.kind -eq 'question') { $ok.Text = 'Submit my answers' } elseif ($p.kind -eq 'recovery') { $ok.Text = 'Writers stopped - release' } elseif ($p.kind -eq 'panel-access') { $ok.Text = if ($p.includeModels) { "Show sessions and models" } else { "Show conversations" } } elseif ($p.kind -eq 'panel-models') { $ok.Text = 'Show model options' } elseif ($p.kind -eq 'panel-thread-status') { $ok.Text = 'View thread status' } elseif ($p.kind -eq 'panel-model-preference') { $ok.Text = 'Save exact model and effort' } elseif ($p.kind -eq 'panel-mode') { $ok.Text = 'Change this mode' } elseif ($p.kind -eq 'governance-opt-in') { $ok.Text = 'Change governance only' } elseif ($p.kind -eq 'governance-list') { $ok.Text = 'Show task summaries' } elseif ($p.kind -eq 'governance-detail') { $ok.Text = 'Show current task detail' } elseif ($p.kind -eq 'governance-plan') { $ok.Text = 'Register plan only' } elseif ($p.kind -eq 'governance-revise') { $ok.Text = 'Revise scope only' } elseif ($p.kind -eq 'governance-link') { $ok.Text = 'Associate this task' } elseif ($p.kind -eq 'governance-approve-task') { $ok.Text = 'Approve exact task scope' } elseif ($p.kind -eq 'governance-orphan-cancel') { $ok.Text = 'Writers stopped - cancel intent' } elseif ($p.kind -eq 'governance-archive') { $ok.Text = 'Archive existing outcome' } elseif ($p.kind -eq 'governance-accept-task') { $ok.Text = 'I verified all checks - accept task' } else { $ok.Text = 'Approve once' }
if ($p.kind -eq 'panel-history') {
  $ok.Text = 'Show history / 查看历史'; $label.Text = '读取本地会话标题、协作状态、标识、时间、模型配置与目录，无标题时显示开头最多 42 字。宿主可能记录。'
} elseif ($p.kind -eq 'panel-prepare') {
  $ok.Text = 'Enable hybrid / 启用协作'; $details.WordWrap = $true
  $label.Text = '请核对会话、模型及隐私。若有 excerpts，24 小时内首次普通新建 Codex 任务会收到这些片段。取消可改为不交接。'
} elseif ($p.kind -eq 'panel-cancel-history') {
  $ok.Text = 'Clear pending / 撤销预设'; $label.Text = '仅撤销待启用的协作配置。'
}
$ok.DialogResult = 'OK'
$ok.Enabled = $false
[void]$buttons.Controls.Add($cancel); [void]$buttons.Controls.Add($ok)
[void]$bottom.Controls.Add($answer); [void]$bottom.Controls.Add($label); [void]$bottom.Controls.Add($buttons)
[void]$f.Controls.Add($details); [void]$f.Controls.Add($bottom)
$f.CancelButton = $cancel
$script:failure = 2
$timer = New-Object Windows.Forms.Timer
$timer.Interval = 35000
$timer.Add_Tick({ $script:failure = 4; $f.Close() })
# Check the actual native HWND after Shown is dispatched. Do not allow an
# affirmative click before verifying visibility and screen intersection.
$f.Add_Shown({
  [void]$cancel.Focus()
  [void]$f.BeginInvoke([Action]{
    $visible = [Agy.Native]::IsWindowVisible($f.Handle)
    $inside = @([Windows.Forms.Screen]::AllScreens | Where-Object { $_.WorkingArea.Contains($f.Bounds) }).Count -gt 0
    if (-not $visible -or -not $inside) { $script:failure = 3; $f.Close(); return }
    [Console]::Error.Write('AGY_WINDOW_VISIBLE' + [char]10)
    $ok.Enabled = $true
  })
})
try {
  $timer.Start()
  if ($f.ShowDialog() -ne [Windows.Forms.DialogResult]::OK) { exit $script:failure }
  if ($p.kind -eq 'question') {
    [Console]::WriteLine($answer.Text)
  } elseif ($p.kind -eq 'recovery') { [Console]::WriteLine('{"decision":"release"}') }
  elseif ($p.kind -eq 'panel-access') { [Console]::WriteLine('{"decision":"view"}') }
  elseif ($p.kind -eq 'panel-history') { [Console]::WriteLine('{"decision":"view-history"}') }
  elseif ($p.kind -eq 'panel-prepare') { [Console]::WriteLine('{"decision":"prepare-history"}') }
  elseif ($p.kind -eq 'panel-cancel-history') { [Console]::WriteLine('{"decision":"cancel-history"}') }
  elseif ($p.kind -eq 'panel-models') { [Console]::WriteLine('{"decision":"view-models"}') }
  elseif ($p.kind -eq 'panel-thread-status') { [Console]::WriteLine('{"decision":"view-thread-status"}') }
  elseif ($p.kind -eq 'panel-model-preference') { [Console]::WriteLine('{"decision":"change-model-preference"}') }
  elseif ($p.kind -eq 'panel-mode') { [Console]::WriteLine('{"decision":"change-mode"}') }
  elseif ($p.kind -eq 'governance-opt-in') { [Console]::WriteLine('{"decision":"change-governance"}') }
  elseif ($p.kind -eq 'governance-list') { [Console]::WriteLine('{"decision":"view-tasks"}') }
  elseif ($p.kind -eq 'governance-detail') { [Console]::WriteLine('{"decision":"view-task-detail"}') }
  elseif ($p.kind -eq 'governance-plan') { [Console]::WriteLine('{"decision":"register-task"}') }
  elseif ($p.kind -eq 'governance-revise') { [Console]::WriteLine('{"decision":"revise-task-scope"}') }
  elseif ($p.kind -eq 'governance-link') { [Console]::WriteLine('{"decision":"link-task"}') }
  elseif ($p.kind -eq 'governance-approve-task') { [Console]::WriteLine('{"decision":"approve-task-scope"}') }
  elseif ($p.kind -eq 'governance-orphan-cancel') { [Console]::WriteLine('{"decision":"cancel-orphan"}') }
  elseif ($p.kind -eq 'governance-archive') { [Console]::WriteLine('{"decision":"archive-task"}') }
  elseif ($p.kind -eq 'governance-accept-task') { [Console]::WriteLine('{"decision":"accept-task-result"}') }
  else { [Console]::WriteLine('{"decision":"accept"}') }
} finally { $timer.Stop(); $timer.Dispose(); $f.Dispose() }
`;

export async function windowsUserPresenter(prompt, signal, progress) {
  if (!['command', 'question', 'recovery', 'panel-history', 'panel-prepare', 'panel-cancel-history', 'panel-access', 'panel-mode', 'panel-models', 'panel-model-preference', 'panel-thread-status', 'governance-opt-in', 'governance-list', 'governance-detail', 'governance-plan', 'governance-revise', 'governance-link', 'governance-approve-task', 'governance-orphan-cancel', 'governance-archive', 'governance-accept-task'].includes(prompt?.kind)) fail();
  if (process.platform !== 'win32' || !process.env.SystemRoot || !path.win32.isAbsolute(process.env.SystemRoot)) throw new InteractionError('launch');
  const exe = path.win32.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Escape formatting controls in displayed JSON, not in the actual request.
  const display = JSON.stringify(prompt, null, 2).replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  const input = JSON.stringify({ kind: prompt.kind, display, includeModels:prompt.includeModels===true });
  if (Buffer.byteLength(input) > 65536) fail();
  const result = await runPromptProcess(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded],
    input, { windowsHide: false, signal, progress, timeout: PROMPT_MS });
  if (!object(result)) throw new InteractionError('invalid_response');
  return prompt.kind === 'question' ? { answers: result } : result;
}


// POSIX is opt-in: configure an absolute, trusted Python 3 executable with
// Tk support in the desktop host environment. No shell, PATH search, remote
// service, automatic installation, or fallback to model-provided consent.
const posixDecisions = Object.freeze({
  'panel-history':'view-history','panel-prepare':'prepare-history','panel-cancel-history':'cancel-history',
  command: 'accept', recovery: 'release', 'panel-access': 'view',
  'panel-mode': 'change-mode', 'panel-models': 'view-models',
  'panel-model-preference': 'change-model-preference',
  'panel-thread-status': 'view-thread-status', 'governance-opt-in': 'change-governance',
  'governance-list': 'view-tasks', 'governance-detail': 'view-task-detail', 'governance-plan': 'register-task',
  'governance-revise': 'revise-task-scope', 'governance-link': 'link-task', 'governance-approve-task': 'approve-task-scope',
  'governance-orphan-cancel': 'cancel-orphan', 'governance-archive': 'archive-task', 'governance-accept-task': 'accept-task-result', question: null
});
export async function posixUserPresenter(prompt, python = process.env.AGY_RESEARCH_GUI_PYTHON, signal, progress) {
  if (!['linux', 'darwin'].includes(process.platform) ||
      !Object.hasOwn(posixDecisions, prompt?.kind) ||
      typeof python !== 'string' || !path.isAbsolute(python) ||
      /[\r\n\0]/.test(python)) fail();
  let executable;
  try {
    executable = fs.realpathSync.native(python);
    if (!fs.statSync(executable).isFile()) fail();
    fs.accessSync(executable, fs.constants.X_OK);
  } catch { return fail(); }
  const display = JSON.stringify(prompt, null, 2).replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const input = JSON.stringify({ kind: prompt.kind, display });
  if (Buffer.byteLength(input) > 65536) fail();
  const script = fileURLToPath(new URL('./posix-user-prompt.py', import.meta.url));
  const result = await runPromptProcess(executable, ['-I', '-B', script], input, {signal,progress});
  if (!object(result)) fail();
  if (prompt.kind === 'question') return { answers: result };
  if (Object.keys(result).length !== 1 || result.decision !== posixDecisions[prompt.kind]) fail();
  return result;
}
export function localUserPresenter(prompt, signal, progress) {
  return process.platform === 'win32' ? windowsUserPresenter(prompt, signal, progress) : posixUserPresenter(prompt, undefined, signal, progress);
}
