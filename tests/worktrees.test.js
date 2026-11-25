'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { run } = require('../src/cli/main');
const { createGit } = require('../src/infra/git');
const { parseWorktrees } = require('../src/domain/worktrees');
const { tempRoot, makeVault, snapshot } = require('./helpers');

const REPO = path.resolve(__dirname, '..');

const PORCELAIN = [
  'worktree D:/Repos/Backend', 'HEAD 1111111111111111111111111111111111111111', 'branch refs/heads/main', '',
  'worktree D:/Repos/Backend.worktrees/feature/a', 'HEAD 2222222222222222222222222222222222222222', 'branch refs/heads/feature/a', '',
  'worktree D:/Repos/Backend.worktrees/detached', 'HEAD 3333333333333333333333333333333333333333', 'detached', '',
  'worktree D:/Repos/Backend.worktrees/gone', 'HEAD 4444444444444444444444444444444444444444', 'branch refs/heads/gone', 'prunable gitdir file points to non-existent location', '',
].join('\n');

test('parseWorktrees: path, branch, and the main worktree first; detached and prunable are marked', () => {
  const rows = parseWorktrees(PORCELAIN);
  assert.deepEqual(rows.map((r) => r.path), [path.resolve('D:/Repos/Backend'), path.resolve('D:/Repos/Backend.worktrees/feature/a'), path.resolve('D:/Repos/Backend.worktrees/detached'), path.resolve('D:/Repos/Backend.worktrees/gone')]);
  assert.deepEqual(rows.map((r) => r.branch), ['main', 'feature/a', null, 'gone']);
  assert.deepEqual(rows.map((r) => r.main), [true, false, false, false]);
  assert.deepEqual(rows.map((r) => r.prunable), [false, false, false, true]);
  assert.deepEqual(parseWorktrees(''), []);
  assert.deepEqual(parseWorktrees('not porcelain at all'), []);
});

test('git.worktrees: one fixed argument list, run inside the project; not a repository gives null', () => {
  const calls = [];
  const git = createGit({ runner: (args, opts) => { calls.push([args, opts.cwd]); return PORCELAIN; } });
  assert.equal(git.worktrees('/work/proj').length, 4);
  assert.deepEqual(calls, [[['worktree', 'list', '--porcelain'], '/work/proj']]);
  const broken = createGit({ runner: () => { const e = new Error('fatal: not a git repository'); e.stderr = 'fatal: not a git repository'; throw e; } });
  assert.equal(broken.worktrees('/work/proj'), null);
});

// ── real git: doctor reports every worktree of the repository ──────────────────────────────

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function sink() { let s = ''; return { write: (x) => { s += x; return true; }, text: () => s, isTTY: false }; }
function cli(argv, { home, cwd, env = {} } = {}) {
  const out = sink(); const err = sink();
  const code = run(argv, { env: { NO_COLOR: '1', ...env }, homedir: home, scriptDir: REPO, stdout: out, stderr: err, cwd });
  return { code, out: out.text(), err: err.text() };
}

/** A repository with three extra worktrees, in a home that has a vault, one source and a built library. */
function repoWorld(t) {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own']);
  const ext = makeVault(root, 'ext', ['extra']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);

  const main = path.join(root, 'app'); fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(main, 'README.md'), 'x');
  git(main, 'add', '.'); git(main, 'commit', '-q', '-m', 'init');
  const wt = {};
  for (const name of ['a', 'b', 'c']) { wt[name] = path.join(root, `app-${name}`); git(main, 'worktree', 'add', '-q', '-b', `br-${name}`, wt[name]); }
  const doctor = (project) => JSON.parse(cli(['doctor', '--path', project, '--json'], { home, env }).out);
  const wire = (project, target) => assert.equal(cli(['link', '--path', project, '--target', target], { home, env }).code, 0);
  return { root, home, env, main, wt, doctor, wire };
}

test('doctor lists the worktrees of a repository and how each is wired, and counts the folders an agent will list', (t) => {
  const { root, home, env, main, wt, doctor, wire } = repoWorld(t);
  wire(main, 'codex');                                   // library link
  wire(wt.a, 'codex');                                   // library link
  fs.mkdirSync(path.join(wt.b, '.codex', 'skills', 'mine'), { recursive: true });
  fs.writeFileSync(path.join(wt.b, '.codex', 'skills', 'mine', 'SKILL.md'), '---\nname: mine\n---\n'); // unrelated folder
  wire(wt.c, 'claude');                                  // a different agent; no codex folder

  const before = snapshot(root);
  const report = doctor(wt.a);
  assert.deepEqual(snapshot(root), before, 'reading worktrees writes nothing');

  const rows = report.worktrees.rows;
  assert.equal(rows.length, 4, 'the repository, and the three added worktrees');
  assert.equal(rows.filter((r) => r.current).length, 1, 'the one doctor was run in');
  assert.equal(rows.find((r) => r.current).path, wt.a);
  assert.equal(rows.find((r) => r.main).path, main);

  const kindOf = (project, id) => rows.find((r) => r.path === project).targets[id];
  assert.equal(kindOf(main, 'codex').kind, 'library-link');
  assert.equal(kindOf(wt.b, 'codex').kind, 'unrelated-directory');
  assert.equal(kindOf(wt.c, 'codex'), undefined, 'a folder that is not there is not listed');
  assert.equal(kindOf(wt.c, 'claude').kind, 'library-link');

  assert.deepEqual(report.worktrees.folders, { codex: 3, claude: 1 }, 'codex finds three .codex/skills, so it lists each skill up to three times');

  const text = cli(['doctor', '--path', wt.a], { home, env }).out;
  assert.match(text, /4 worktrees/);
  assert.match(text, /codex:\s+3 folders/);
  assert.match(text, /listed up to 3 times/);
});

test('doctor: a project that is not in a git repository, or has no other worktree, has no worktrees section', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own']);
  const project = path.join(root, 'plain'); fs.mkdirSync(project);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  const plain = JSON.parse(cli(['doctor', '--path', project, '--json'], { home, env }).out);
  assert.equal(plain.worktrees, null);

  git(project, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(project, 'f'), 'x'); git(project, 'add', '.'); git(project, 'commit', '-q', '-m', 'i');
  const alone = JSON.parse(cli(['doctor', '--path', project, '--json'], { home, env }).out);
  assert.equal(alone.worktrees, null, 'a repository with one worktree has nothing to group');
  assert.doesNotMatch(cli(['doctor', '--path', project], { home, env }).out, /worktrees/);
});

test('doctor: a worktree whose folder has gone is reported as gone and is not inspected', (t) => {
  const { main, wt, doctor } = repoWorld(t);
  fs.rmSync(wt.c, { recursive: true, force: true });
  const rows = doctor(main).worktrees.rows;
  const gone = rows.find((r) => r.path === wt.c);
  assert.equal(gone.gone, true);
  assert.deepEqual(gone.targets, {});
});
