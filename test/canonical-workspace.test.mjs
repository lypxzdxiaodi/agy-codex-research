import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { workspaceFor, workspacesConflict } from '../src/canonical-workspace.mjs';

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy workspace-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync.native(dir);
}
function mkdir(p) { fs.mkdirSync(p, { recursive: true }); return p; }
function git(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr || r.error?.message);
}

test('observed Git root, subdirectories and aliases resolve to one reservation', t => {
  const base = setup(t), repo = mkdir(path.join(base, 'repo')), sub = mkdir(path.join(repo, 'sub'));
  git(repo, 'init', '-q');
  const alias = path.join(base, 'alias');
  fs.symlinkSync(repo, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const a = workspaceFor(sub, repo), b = workspaceFor(alias, path.join(alias, 'sub'));
  assert.equal(a.root, repo); assert.equal(b.root, repo); assert.equal(b.cwd, sub);
  assert.equal(a.commonDir, b.commonDir); assert.equal(workspacesConflict(a, b), true);
  for (const bad of [base, '.', undefined, path.join(repo, 'missing')])
    assert.throws(() => workspaceFor(repo, bad));
  const outside = mkdir(path.join(base, 'outside')), escape = path.join(repo, 'escape');
  fs.symlinkSync(outside, escape, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => workspaceFor(repo, escape));
  const nested = mkdir(path.join(repo, 'nested')); git(nested, 'init', '-q');
  assert.throws(() => workspaceFor(repo, nested));
});

test('linked worktrees share exclusion identity without authorizing cross-worktree cwd', t => {
  const base = setup(t), repo = mkdir(path.join(base, 'repo')), linked = path.join(base, 'linked');
  git(repo, 'init', '-q');
  git(repo, '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '-qm', 'fixture');
  git(repo, 'worktree', 'add', '--detach', linked, 'HEAD');
  const a = workspaceFor(repo, repo), b = workspaceFor(linked, linked);
  assert.notEqual(a.root, b.root); assert.equal(a.commonDir, b.commonDir);
  assert.equal(workspacesConflict(a, b), true);
  assert.throws(() => workspaceFor(repo, linked));
});

test('non-Git workspaces exclude parent/child but not similarly named siblings', t => {
  const base = setup(t), a = mkdir(path.join(base, 'project')), child = mkdir(path.join(a, 'sub'));
  const sibling = mkdir(path.join(base, 'project-other'));
  const first = workspaceFor(a, child), second = workspaceFor(child, child), other = workspaceFor(sibling, sibling);
  assert.equal(first.root, a); assert.equal(first.commonDir, null);
  assert.equal(workspacesConflict(first, second), true);
  assert.equal(workspacesConflict(first, other), false);
  assert.throws(() => workspaceFor(a, sibling));
  const nested = mkdir(path.join(a, 'repo')); git(nested, 'init', '-q');
  assert.throws(() => workspaceFor(a, nested));
});

test('case-distinct directories are never an authorization alias on case-sensitive volumes', t => {
  const base = setup(t), first = mkdir(path.join(base, 'Case'));
  const other = path.join(base, 'case');
  if (fs.existsSync(other)) return t.skip('case-insensitive test volume');
  mkdir(other);
  assert.throws(() => workspaceFor(first, other));
});
