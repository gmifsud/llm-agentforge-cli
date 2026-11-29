'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../src/cli/main');
const { tempRoot, snapshot } = require('./helpers');

const REPO = path.resolve(__dirname, '..');

function sink() { let s = ''; return { write: (x) => { s += x; return true; }, text: () => s, isTTY: false }; }
function cli(argv, { home, env = {} } = {}) {
  const out = sink(); const err = sink();
  const code = run(argv, { env: { NO_COLOR: '1', ...env }, homedir: home, scriptDir: REPO, stdout: out, stderr: err, cwd: home });
  return { code, out: out.text(), err: err.text() };
}

/** A vault whose skills have a category and a description of a chosen length, so the budget arithmetic is exact. */
function world(t, skills) {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = path.join(root, 'vault');
  for (const [name, category, chars] of skills) {
    fs.mkdirSync(path.join(vault, name), { recursive: true });
    const cat = category ? `category: ${category}\n` : '';
    fs.writeFileSync(path.join(vault, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${'x'.repeat(chars)}\n${cat}---\n`);
  }
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  const suggest = (...args) => { const r = cli(['set', 'suggest', '--json', ...args], { home, env }); return { ...r, report: r.out ? JSON.parse(r.out) : null }; };
  return { root, home, env, suggest };
}

const SKILLS = [['a1', 'alpha', 100], ['a2', 'alpha', 100], ['b1', 'beta', 300], ['b2', 'beta', 500], ['c1', 'gamma', 50], ['u1', null, 40]];

test('set suggest with nothing preferred shows what each category costs, proposes nothing, and writes nothing', (t) => {
  const { root, home, env, suggest } = world(t, SKILLS);
  const before = snapshot(root);
  const { code, report } = suggest('--budget', '700');
  assert.equal(code, 0);
  assert.deepEqual(snapshot(root), before);
  assert.equal(report.budgetChars, 700);
  const row = (name) => report.groups.find((g) => g.name === name);
  assert.deepEqual([row('alpha').skills, row('alpha').chars], [2, 200]);
  assert.deepEqual([row('beta').skills, row('beta').chars], [2, 800]);
  assert.deepEqual([row('gamma').skills, row('gamma').chars], [1, 50]);
  assert.deepEqual([row('(no category)').skills, row('(no category)').chars], [1, 40]);
  assert.equal(report.proposal, null);
  const text = cli(['set', 'suggest', '--budget', '700'], { home, env }).out;
  assert.match(text, /alpha/);
  assert.match(text, /--prefer/);
});

test('set suggest fills the budget in the order you prefer, and cuts the longest descriptions of a category that does not fully fit', (t) => {
  const { suggest } = world(t, SKILLS);
  const { code, report } = suggest('--budget', '700', '--prefer', 'alpha,beta');
  assert.equal(code, 0);
  const p = report.proposal;
  assert.deepEqual(p.rules, [{ type: 'category', value: 'alpha' }, { type: 'category', value: 'beta' }, { type: 'skill', value: 'b2', exclude: true }]);
  assert.deepEqual([p.skills, p.chars, p.fits], [3, 500, true], 'a1, a2 and b1 fit in 700; b2 (500 more) does not');
  assert.deepEqual(p.cut, ['b2']);
  assert.deepEqual(p.command, ['set', 'create', 'starter', '--include', 'category:alpha', '--include', 'category:beta', '--exclude', 'skill:b2']);
});

test('the command set suggest prints really makes a set that fits the budget', (t) => {
  const { home, env, suggest } = world(t, SKILLS);
  const { report } = suggest('--budget', '700', '--prefer', 'alpha,beta', '--name', 'mine');
  assert.equal(report.proposal.command[2], 'mine');
  const made = cli(report.proposal.command, { home, env });
  assert.equal(made.code, 0, made.out + made.err);
  const shown = JSON.parse(cli(['set', 'show', 'mine', '--json'], { home, env }).out);
  assert.deepEqual(shown.skills.sort(), ['a1', 'a2', 'b1']);
});

test('set suggest takes the categories however the shell hands them over: one list, or separate words as PowerShell does for an unquoted a,b,c', (t) => {
  const { suggest } = world(t, SKILLS);
  const names = (r) => r.report.proposal.rules.filter((x) => x.type === 'category').map((x) => x.value);
  assert.deepEqual(names(suggest('--budget', '700', '--prefer', 'alpha,beta')), ['alpha', 'beta'], 'one comma list');
  assert.deepEqual(names(suggest('--budget', '700', '--prefer', 'alpha', 'beta')), ['alpha', 'beta'], 'separate words: PowerShell splits an unquoted list');
  assert.deepEqual(names(suggest('--budget', '700', '--prefer', 'alpha', 'beta,gamma')), ['alpha', 'beta', 'gamma'], 'a mix');
  assert.deepEqual(names(suggest('--budget', '700', '--prefer', 'category:alpha,category:beta')), ['alpha', 'beta'], 'with the category: prefix');
});

test('set suggest: a category that does not exist is named and skipped, and the rest still counts', (t) => {
  const { suggest } = world(t, SKILLS);
  const { code, report } = suggest('--budget', '700', '--prefer', 'nope,gamma');
  assert.equal(code, 0);
  assert.deepEqual(report.unknown, ['nope']);
  assert.deepEqual(report.proposal.rules, [{ type: 'category', value: 'gamma' }]);
  assert.equal(report.proposal.skills, 1);
});

test('set suggest: with the default budget everything preferred fits, and a bad budget is a usage error', (t) => {
  const { suggest } = world(t, SKILLS);
  const all = suggest('--prefer', 'alpha,beta,gamma');
  assert.equal(all.report.budgetChars, 8000);
  assert.equal(all.report.proposal.skills, 5);
  assert.deepEqual(all.report.proposal.cut, []);
  assert.equal(suggest('--budget', 'lots').code, 2);
  assert.equal(suggest('--budget', '0').code, 2);
});

test('set suggest: nothing at all fits when the first skill is bigger than the budget, and it says so', (t) => {
  const { suggest } = world(t, [['big', 'alpha', 900]]);
  const { code, report } = suggest('--budget', '100', '--prefer', 'alpha');
  assert.equal(code, 0);
  assert.equal(report.proposal.skills, 0);
  assert.equal(report.proposal.command, null, 'no command for an empty set');
});
