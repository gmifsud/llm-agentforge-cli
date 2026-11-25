'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../src/cli/main');
const { tempRoot, makeVault, snapshot, mkLink } = require('./helpers');

const REPO = path.resolve(__dirname, '..');

function sink() { let s = ''; return { write: (x) => { s += x; return true; }, text: () => s, isTTY: false }; }

function cli(argv, { home, cwd, env = {} } = {}) {
  const out = sink(); const err = sink();
  const code = run(argv, { env: { NO_COLOR: '1', ...env }, homedir: home, scriptDir: REPO, stdout: out, stderr: err, cwd });
  return { code, out: out.text(), err: err.text() };
}

/**
 * A home with a vault (own, shared), one registered source (extra, shared) and a built library. `shared` is in both
 * with different content, so the vault's copy wins. `project` exists and is empty.
 */
function world(t) {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own', 'shared']);
  const ext = makeVault(root, 'ext', ['extra', 'shared']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  const link = (target, ...more) => assert.equal(cli(['link', '--path', project, '--target', target, ...more], { home, env }).code, 0);
  const explain = (skill, target = 'codex', extra = []) => {
    const r = cli(['explain', skill, '--path', project, '--target', target, '--json', ...extra], { home, env });
    return { ...r, report: r.out ? JSON.parse(r.out) : null };
  };
  return { root, home, vault, ext, env, project, link, explain };
}

const step = (report, id) => report.steps.find((s) => s.id === id);

test('explain: a skill that no source holds is lost at the source step, and later steps are not checked', (t) => {
  const { link, explain } = world(t);
  link('codex');
  const { code, report } = explain('nope');
  assert.equal(code, 1);
  assert.equal(report.reaches, false);
  assert.equal(report.lostAt, 'source');
  assert.equal(step(report, 'source').status, 'lost');
  for (const id of ['merge', 'set', 'delivery', 'rules', 'shadow', 'listing']) assert.equal(step(report, id).status, 'skipped', id);
  assert.match(report.verdict, /nope/);
});

test('explain: a skill that reaches the agent exits 0 with every step ok', (t) => {
  const { link, explain } = world(t);
  link('codex');
  const { code, report } = explain('extra');
  assert.equal(code, 0);
  assert.deepEqual([report.reaches, report.lostAt], [true, null]);
  assert.deepEqual(report.steps.map((s) => [s.id, s.status]), [['source', 'ok'], ['merge', 'ok'], ['set', 'skipped'], ['delivery', 'ok'], ['rules', 'ok'], ['shadow', 'ok'], ['listing', 'ok']]);
});

test('explain: a skill the tool cannot load is lost at the rules step for that tool only', (t) => {
  const { ext, home, env, link, explain } = world(t);
  fs.mkdirSync(path.join(ext, 'bare')); fs.writeFileSync(path.join(ext, 'bare', 'SKILL.md'), 'Just instructions, no frontmatter.\n');
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  link('codex'); link('claude');
  const codex = explain('bare', 'codex');
  assert.equal(codex.code, 1);
  assert.equal(codex.report.lostAt, 'rules');
  assert.equal(step(codex.report, 'delivery').status, 'ok', 'it is in the folder; the tool will not load it');
  assert.match(step(codex.report, 'rules').summary, /frontmatter/);
  for (const id of ['shadow', 'listing']) assert.equal(step(codex.report, id).status, 'skipped', id);
  assert.equal(explain('bare', 'claude').code, 0, 'Claude Code falls back to the folder name');
});

test('explain: a plain folder that has the skill is a caveat that says it is not kept in step, not that a copy is out of date', (t) => {
  const { project, vault, explain } = world(t);
  fs.mkdirSync(path.join(project, '.claude', 'skills', 'own'), { recursive: true });
  // The same bytes the vault holds, copied in by hand: nothing records it as a copy, so nothing keeps it current.
  fs.copyFileSync(path.join(vault, 'own', 'SKILL.md'), path.join(project, '.claude', 'skills', 'own', 'SKILL.md'));
  const same = explain('own', 'claude');
  assert.equal(same.code, 0);
  assert.equal(step(same.report, 'delivery').status, 'degraded');
  assert.match(step(same.report, 'delivery').summary, /not kept in step/);
  assert.doesNotMatch(step(same.report, 'delivery').summary, /out of date/);

  fs.writeFileSync(path.join(project, '.claude', 'skills', 'own', 'SKILL.md'), '---\nname: own\ndescription: a different own\n---\n');
  assert.match(step(explain('own', 'claude').report, 'delivery').summary, /own version/, 'different content is the owner\'s version');
});

test('explain: a source skill is lost at delivery when the project is wired to the vault only, with the command that fixes it', (t) => {
  const { project, vault, link, explain } = world(t);
  link('gemini', '--vault', vault);
  const { code, report } = explain('extra', 'gemini');
  assert.equal(code, 1);
  assert.equal(report.lostAt, 'delivery');
  assert.equal(step(report, 'source').status, 'ok');
  assert.match(step(report, 'delivery').summary, /vault/);
  assert.deepEqual(step(report, 'delivery').fix, ['link', '--path', project, '--target', 'gemini', '--force']);
  assert.equal(explain('own', 'gemini').code, 0, 'a vault skill still reaches a vault-only link');
});

test('explain: an unrelated folder loses the library skill at delivery and offers the merging link', (t) => {
  const { project, explain } = world(t);
  fs.mkdirSync(path.join(project, '.claude', 'skills', 'mine'), { recursive: true });
  fs.writeFileSync(path.join(project, '.claude', 'skills', 'mine', 'SKILL.md'), '---\nname: mine\n---\n');
  const { code, report } = explain('extra', 'claude');
  assert.equal(code, 1);
  assert.equal(report.lostAt, 'delivery');
  assert.deepEqual(step(report, 'delivery').fix, ['link', '--path', project, '--target', 'claude']);
  assert.equal(explain('mine', 'claude').report.steps[0].status, 'lost', 'and the owner\'s own skill is not in the library at all');
});

test('explain: a skill added to a source after the last build is lost at delivery with a rebuild as the fix', (t) => {
  const { ext, link, explain } = world(t);
  link('codex');
  fs.mkdirSync(path.join(ext, 'late')); fs.writeFileSync(path.join(ext, 'late', 'SKILL.md'), '---\nname: late\ndescription: late\n---\n');
  const { code, report } = explain('late');
  assert.equal(code, 1);
  assert.equal(step(report, 'source').status, 'ok');
  assert.equal(report.lostAt, 'delivery');
  assert.deepEqual(step(report, 'delivery').fix, ['repo', 'sync', '--no-fetch']);
});

test('explain: a same-name clash is not a loss, and names the copy that is used and the one that is not', (t) => {
  const { link, explain } = world(t);
  link('codex');
  const { code, report } = explain('shared');
  assert.equal(code, 0);
  assert.equal(step(report, 'merge').status, 'degraded');
  assert.match(step(report, 'merge').summary, /vault.*ext|ext.*vault/);
  assert.equal(report.degraded, true);
  assert.equal(report.reaches, true);
});

test('explain: a personal skill of the same name that the tool prefers is reported, not called a loss', (t) => {
  const { home, link, explain } = world(t);
  link('claude');
  fs.mkdirSync(path.join(home, '.claude', 'skills', 'own'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'skills', 'own', 'SKILL.md'), '---\nname: own\n---\n');
  const { code, report } = explain('own', 'claude');
  assert.equal(code, 0);
  assert.equal(step(report, 'shadow').status, 'degraded');
  assert.match(step(report, 'shadow').summary, /personal/);
  assert.equal(explain('extra', 'claude').report.steps.find((s) => s.id === 'shadow').status, 'ok');
});

test('explain: a description that may be cut from the listing is a warning with exit 0', (t) => {
  const { home, link, explain } = world(t);
  link('codex');
  fs.writeFileSync(path.join(home, '.agentforge', 'config.json'), JSON.stringify({ listingBudgetChars: 1 }));
  const { code, report } = explain('extra');
  assert.equal(code, 0);
  assert.equal(step(report, 'listing').status, 'degraded');
  assert.match(step(report, 'listing').summary, /by name/);
});

test('explain: a skill left out of the set an agent reads is lost at the set step', (t) => {
  const { home, env, link, explain } = world(t);
  assert.equal(cli(['set', 'create', 'small', '--include', 'skill:own'], { home, env }).code, 0);
  link('codex', '--set', 'small');
  assert.equal(explain('own').code, 0);
  const { code, report } = explain('extra');
  assert.equal(code, 1);
  assert.equal(report.lostAt, 'set');
  assert.match(step(report, 'set').summary, /small/);
  assert.equal(step(report, 'delivery').status, 'skipped');
});

test('explain: it writes nothing, gives the same answer twice, and refuses bad arguments with exit 2', (t) => {
  const { root, home, env, project, link, explain } = world(t);
  link('codex');
  const before = snapshot(root);
  const first = explain('shared'), second = explain('shared');
  assert.deepEqual(snapshot(root), before);
  assert.equal(first.out, second.out);

  assert.equal(cli(['explain', '--path', project], { home, env }).code, 2, 'no skill named');
  assert.equal(cli(['explain', 'own', '--path', project, '--target', 'all'], { home, env }).code, 2, 'one target at a time');
  assert.equal(cli(['explain', 'own', '--path', path.join(root, 'nope')], { home, env }).code, 2, 'a folder that does not exist');
});

test('explain: a healthy link in a tool that cannot follow links is lost at delivery, with a copy as the fix', (t) => {
  const { home, project, explain } = world(t);
  fs.mkdirSync(path.join(project, '.agents'), { recursive: true });
  mkLink(path.join(home, '.agentforge', 'merged-skills'), path.join(project, '.agents', 'skills'));
  const { code, report } = explain('own', 'antigravity');
  assert.equal(code, 1);
  assert.equal(report.lostAt, 'delivery');
  assert.match(step(report, 'delivery').summary, /does not follow links/);
  assert.deepEqual(step(report, 'delivery').fix, ['link', '--path', project, '--target', 'antigravity', '--link', 'copy']);
});

test('explain: the text output says each step and the verdict', (t) => {
  const { project, home, env, link } = world(t);
  link('codex');
  const r = cli(['explain', 'extra', '--path', project, '--target', 'codex'], { home, env });
  assert.equal(r.code, 0, r.err);
  for (const id of ['source', 'merge', 'delivery', 'shadow', 'listing']) assert.match(r.out, new RegExp(id));
  assert.match(r.out, /extra reaches codex/);
  const lost = cli(['explain', 'nope', '--path', project, '--target', 'codex'], { home, env });
  assert.equal(lost.code, 1);
  assert.match(lost.out + lost.err, /nope is not available to codex/);
});
