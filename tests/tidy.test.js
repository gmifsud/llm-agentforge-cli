'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { run } = require('../src/cli/main');
const { tempRoot, makeVault, snapshot, mkLink } = require('./helpers');

const REPO = path.resolve(__dirname, '..');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function sink() { let s = ''; return { write: (x) => { s += x; return true; }, text: () => s, isTTY: false }; }
function cli(argv, { home, cwd, env = {} } = {}) {
  const out = sink(); const err = sink();
  const code = run(argv, { env: { NO_COLOR: '1', ...env }, homedir: home, scriptDir: REPO, stdout: out, stderr: err, cwd });
  return { code, out: out.text(), err: err.text() };
}

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const skillText = (name, body = name) => `---\nname: ${name}\ndescription: ${body}\n---\n`;

/**
 * A repository (main + worktrees a, b, c) in a home with a vault (own, shared), a source (extra) and a built library, and
 * a set "small" holding only `own`. The worktrees are wired in four different ways:
 *   main, a   a link to the library
 *   b         a plain folder: own (identical to the library), extra (edited), mine (the owner's), notes.zip
 *   c         a copy agentforge made (recorded), plus mine2 (the owner's)
 */
function world(t) {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own', 'shared']);
  const ext = makeVault(root, 'ext', ['extra']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  const ok = (r) => { assert.equal(r.code, 0, r.out + r.err); return r; };
  ok(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }));
  ok(cli(['repo', 'sync', '--no-fetch'], { home, env }));
  ok(cli(['set', 'create', 'small', '--include', 'skill:own'], { home, env }));

  const main = path.join(root, 'app'); fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  write(path.join(main, 'README.md'), 'x');
  git(main, 'add', '.'); git(main, 'commit', '-q', '-m', 'init');
  const wt = {};
  for (const name of ['a', 'b', 'c']) { wt[name] = path.join(root, `app-${name}`); git(main, 'worktree', 'add', '-q', '-b', `br-${name}`, wt[name]); }

  ok(cli(['link', '--path', main, '--target', 'codex'], { home, env }));
  ok(cli(['link', '--path', wt.a, '--target', 'codex'], { home, env }));
  const b = path.join(wt.b, '.codex', 'skills');
  fs.copyFileSync(path.join(vault, 'own', 'SKILL.md'), (fs.mkdirSync(path.join(b, 'own'), { recursive: true }), path.join(b, 'own', 'SKILL.md')));
  write(path.join(b, 'extra', 'SKILL.md'), skillText('extra', 'edited by the owner'));
  write(path.join(b, 'mine', 'SKILL.md'), skillText('mine'));
  write(path.join(b, 'notes.zip'), 'zip');
  ok(cli(['link', '--path', wt.c, '--target', 'codex', '--link', 'copy'], { home, env }));
  write(path.join(wt.c, '.codex', 'skills', 'mine2', 'SKILL.md'), skillText('mine2'));

  const userLevel = () => ok(cli(['link', '--user', '--target', 'codex', '--set', 'small'], { home, env }));
  const tidy = (...args) => cli(['tidy', '--path', main, '--target', 'codex', ...args], { home, env });
  const plan = (...args) => JSON.parse(tidy('--json', ...args).out);
  const tidied = path.join(home, '.agentforge', 'tidied');
  const live = () => snapshot(root).filter((l) => !l.startsWith(path.join('home', '.agentforge', 'tidied')));
  return { root, home, env, vault, main, wt, userLevel, tidy, plan, tidied, live };
}

const item = (plan, project, op) => plan.rows.find((r) => r.path === project).items.filter((i) => i.op === op);

test('tidy refuses while no user-level folder is managed, and prints the command that makes one', (t) => {
  const { root, tidy } = world(t);
  const before = snapshot(root);
  const r = tidy('--apply');
  assert.equal(r.code, 3, r.out + r.err);
  assert.match(r.err, /agentforge link --user --target codex/);
  assert.deepEqual(snapshot(root), before, 'nothing was touched');
});

test('tidy shows what it would do and changes nothing without --apply', (t) => {
  const { root, home, main, wt, userLevel, tidy, plan } = world(t);
  userLevel();
  const before = snapshot(root);
  const p = plan();
  assert.deepEqual(snapshot(root), before, 'a plan writes nothing');
  assert.equal(p.applied, false);

  assert.equal(item(p, main, 'remove-link').length, 1);
  assert.equal(item(p, wt.a, 'remove-link').length, 1);
  assert.deepEqual(item(p, wt.b, 'move').flatMap((i) => i.names), ['own'], 'only the entry that matches the library byte for byte');
  assert.deepEqual(item(p, wt.b, 'leave').flatMap((i) => i.names).sort(), ['extra', 'mine', 'notes.zip']);
  assert.equal(item(p, wt.c, 'move').flatMap((i) => i.names).includes('mine2'), false, 'the owner\'s skill in a recorded copy stays');
  assert.ok(item(p, wt.c, 'move').flatMap((i) => i.names).includes('shared'), 'what the record names goes');
  assert.match(tidy().out, /dry run|would/i);
  void home;
});

test('tidy --apply removes only what is proven its own, keeps the rest, and leaves the library and the user-level folder alone', (t) => {
  const { root, home, vault, main, wt, userLevel, tidy, plan } = world(t);
  userLevel();
  const library = snapshot(path.join(home, '.agentforge', 'merged-skills'));
  const userCodex = fs.existsSync(path.join(home, '.codex')) ? snapshot(path.join(home, '.codex')) : [];
  void plan;

  const r = tidy('--apply');
  assert.equal(r.code, 0, r.out + r.err);

  assert.ok(!fs.existsSync(path.join(main, '.codex', 'skills')) && !fs.existsSync(path.join(wt.a, '.codex', 'skills')), 'the links are gone');
  assert.deepEqual(snapshot(path.join(home, '.agentforge', 'merged-skills')), library, 'removing a link never touches its target');
  assert.ok(fs.existsSync(path.join(vault, 'own', 'SKILL.md')));

  const b = path.join(wt.b, '.codex', 'skills');
  assert.ok(!fs.existsSync(path.join(b, 'own')), 'the identical copy moved');
  for (const kept of ['extra/SKILL.md', 'mine/SKILL.md', 'notes.zip']) assert.ok(fs.existsSync(path.join(b, kept)), `${kept} stays`);
  assert.equal(fs.readFileSync(path.join(b, 'extra', 'SKILL.md'), 'utf8'), skillText('extra', 'edited by the owner'));

  const c = path.join(wt.c, '.codex', 'skills');
  assert.deepEqual(fs.readdirSync(c), ['mine2'], 'only the owner\'s skill is left in the recorded copy');
  assert.ok(!fs.existsSync(path.join(wt.c, '.codex', '.agentforge-skills.json')), 'and its record went with the copies');

  assert.deepEqual(userCodex, fs.existsSync(path.join(home, '.codex')) ? snapshot(path.join(home, '.codex')) : [], 'the user-level folder is not touched');
  assert.ok(fs.existsSync(path.join(home, '.codex', 'skills', 'own', 'SKILL.md')), 'and still provides the skills');
  const manifests = fs.readdirSync(path.join(home, '.agentforge', 'tidied'));
  assert.equal(manifests.length, 1);
  assert.match(r.out, new RegExp(manifests[0]), 'the id to undo with is printed');
  void root;
});

test('tidy --include-edited also moves a library-named entry the owner edited, and still never an unrelated one', (t) => {
  const { wt, userLevel, tidy } = world(t);
  userLevel();
  assert.equal(tidy('--apply', '--include-edited').code, 0);
  const b = path.join(wt.b, '.codex', 'skills');
  assert.ok(!fs.existsSync(path.join(b, 'extra')), 'the edited library skill moved (and can be restored)');
  assert.ok(fs.existsSync(path.join(b, 'mine', 'SKILL.md')) && fs.existsSync(path.join(b, 'notes.zip')), 'the owner\'s own files never move');
});

test('tidy --undo puts every link and every moved entry back exactly, and a second undo is refused', (t) => {
  const { tidied, userLevel, tidy, live } = world(t);
  userLevel();
  const before = live();
  assert.equal(tidy('--apply', '--include-edited').code, 0);
  assert.notDeepEqual(live(), before);

  const id = fs.readdirSync(tidied)[0];
  const back = tidy('--undo', id);
  assert.equal(back.code, 0, back.out + back.err);
  assert.deepEqual(live(), before, 'the trees are the same as before tidy');

  const again = tidy('--undo', id);
  assert.equal(again.code, 3, 'it was already undone');
  assert.match(again.err, /already/);
});

test('tidy --undo last undoes the most recent run', (t) => {
  const { userLevel, tidy, live } = world(t);
  userLevel();
  const before = live();
  assert.equal(tidy('--apply').code, 0);
  assert.equal(tidy('--undo', 'last').code, 0);
  assert.deepEqual(live(), before);
});

test('tidy --undo refuses to put an entry back through a link that now stands where its folder was', (t) => {
  const { root, wt, userLevel, tidy } = world(t);
  userLevel();
  assert.equal(tidy('--apply').code, 0);
  // The worktree's skills folder is re-wired to a folder that holds none of the moved names, as a library or vault
  // would for a skill whose source was dropped. A lax check would take each name for "missing" and move it in there.
  const target = path.join(root, 'someone-elses-folder'); fs.mkdirSync(target);
  const c = path.join(wt.c, '.codex', 'skills');
  fs.renameSync(c, `${c}-saved`);
  mkLink(target, c);
  const back = tidy('--undo', 'last');
  assert.equal(back.code, 3, back.out + back.err);
  assert.deepEqual(fs.readdirSync(target), [], 'nothing was written through the link');
});

test('tidy --undo skips a link that is already back, so a half-finished undo can be run again', (t) => {
  const { home, main, userLevel, tidy } = world(t);
  userLevel();
  assert.equal(tidy('--apply').code, 0);
  mkLink(path.join(home, '.agentforge', 'merged-skills'), path.join(main, '.codex', 'skills'));   // back already, as an interrupted undo would leave it
  const back = tidy('--undo', 'last');
  assert.equal(back.code, 0, back.out + back.err);
});

test('tidy never removes the user-level folder, even when the home folder is itself a worktree', (t) => {
  const { root, home, env, userLevel } = world(t);
  userLevel();
  git(home, 'init', '-q', '-b', 'main');
  git(home, 'commit', '--allow-empty', '-q', '-m', 'init');
  git(home, 'worktree', 'add', '-q', '-b', 'hw', path.join(root, 'home-wt'));
  const r = cli(['tidy', '--path', home, '--target', 'codex', '--apply'], { home, env });
  assert.equal(r.code, 0, r.out + r.err);
  assert.ok(fs.existsSync(path.join(home, '.codex', 'skills', 'own', 'SKILL.md')), 'the folder every project reads is still wired');
});

test('tidy leaves a worktree whose dot folder is a link to another folder, and the apply does not trip over it', (t) => {
  const { wt, userLevel, tidy, plan } = world(t);
  userLevel();
  fs.rmSync(path.join(wt.a, '.codex'), { recursive: true });
  mkLink(path.join(wt.c, '.codex'), path.join(wt.a, '.codex'));
  const row = plan().rows.find((r) => r.path === wt.a);
  assert.deepEqual(row.items.map((i) => i.op), ['leave']);
  const r = tidy('--apply');
  assert.equal(r.code, 0, r.out + r.err);
});

test('tidy refuses a project that is not in a repository with other worktrees, and a missing folder', (t) => {
  const { root, home, env, userLevel } = world(t);
  userLevel();
  const plain = path.join(root, 'plain'); fs.mkdirSync(plain);
  assert.equal(cli(['tidy', '--path', plain, '--target', 'codex'], { home, env }).code, 2);
  assert.equal(cli(['tidy', '--path', path.join(root, 'nope'), '--target', 'codex'], { home, env }).code, 2);
});
