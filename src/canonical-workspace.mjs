// Internal admission helper. Resolve actual filesystem identities, never trust a
// model-supplied cwd as the observed host workspace. No locks or dispatch here.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const deny = () => { throw Error('Workspace identity unavailable or outside observed workspace'); };
const key = p => process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p;
function directory(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || /[\r\n\0]/.test(p)) deny();
  const actual = fs.realpathSync.native(p);
  if (!fs.statSync(actual).isDirectory()) deny();
  return actual;
}
// Authorization uses exact canonical paths; case folding is only a conservative
// conflict rule (case-sensitive volumes exist on Windows and macOS too).
function contains(root, child) {
  return child === root || child.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}
function git(cwd, args) {
  // Ignore caller-provided Git overrides; they can redirect repository lookup.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith('GIT_')));
  return spawnSync('git', ['-C', cwd, 'rev-parse', ...args], {
    encoding: 'utf8', env: { ...env, LC_ALL: 'C' }, windowsHide: true, timeout: 5000
  });
}
function output(r) {
  if (r.error || r.status !== 0 || typeof r.stdout !== 'string') deny();
  return directory(r.stdout.replace(/\r?\n$/, ''));
}
function identity(cwd) {
  const root = git(cwd, ['--show-toplevel']);
  if (root.status === 128 && !root.error && /not a git repository/i.test(root.stderr ?? '')) {
    return { root: cwd, commonDir: null };
  }
  const actual = output(root);
  if (!contains(actual, cwd)) deny();
  const commonDir = output(git(cwd, ['--path-format=absolute', '--git-common-dir']));
  return { root: actual, commonDir };
}

// Require an explicit requested directory in the observed project. In a non-Git
// workspace reserve the whole observed directory. A nested repository or another
// worktree must be independently observed, even if its Git common dir matches.
export function workspaceFor(observedCwd, requestedCwd) {
  try {
    const observed = identity(directory(observedCwd));
    const requested = directory(requestedCwd);
    if (!contains(observed.root, requested)) deny();
    const target = identity(requested);
    if (observed.commonDir === null) {
      if (target.commonDir !== null) deny();
    } else if (target.commonDir === null || target.root !== observed.root ||
      target.commonDir !== observed.commonDir) deny();
    return { ...observed, cwd: requested };
  } catch { return deny(); }
}

// Conservative exclusion across overlapping directories and linked worktrees.
// Only compare identities obtained from workspaceFor or validated local records.
export function workspacesConflict(a, b) {
  return contains(key(a.root), key(b.root)) || contains(key(b.root), key(a.root)) ||
    (a.commonDir !== null && b.commonDir !== null && key(a.commonDir) === key(b.commonDir));
}
