'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../src/cli/main');
const { readNodusPackage } = require('../src/discovery/nodus');
const { tempRoot, makeVault, snapshot } = require('./helpers');

const REPO = path.resolve(__dirname, '..');

function sink() { let s = ''; return { write: (x) => { s += x; return true; }, text: () => s, isTTY: false }; }
function cli(argv, { home, env = {} } = {}) {
  const out = sink(); const err = sink();
  const code = run(argv, { env: { NO_COLOR: '1', ...env }, homedir: home, scriptDir: REPO, stdout: out, stderr: err, cwd: home });
  return { code, out: out.text(), err: err.text() };
}

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** A package in the Nodus layout: SKILL.md is plain instructions, skill.json carries the name and description. */
function nodusSkill(dir, manifest, body = 'Turn a goal into steps.\nRespond in the user\'s language.\n') {
  write(path.join(dir, 'SKILL.md'), body);
  if (manifest) write(path.join(dir, 'skill.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
}

test('readNodusPackage: a plain SKILL.md beside a skill.json is a Nodus package; anything else is not', (t) => {
  const root = tempRoot(t);
  const pkg = (name, manifest, body) => { const d = path.join(root, name); nodusSkill(d, manifest, body); return d; };

  const prompt = readNodusPackage(pkg('prompt', { id: 'prompt', name: 'Action Planner', description: 'Turn a goal into steps.', category: 'Planning', capabilities: [], tools: [] }));
  assert.deepEqual(prompt, { name: 'Action Planner', description: 'Turn a goal into steps.', category: 'Planning', needs: [] });

  const bound = readNodusPackage(pkg('bound', { name: 'Legalize', description: 'Find laws.', capabilities: ['nodus:legal'], tools: [{ id: 'search' }, 'fetch'] }));
  assert.deepEqual(bound.needs, ['nodus:legal', 'tool:search', 'tool:fetch']);

  assert.equal(readNodusPackage(pkg('agent', { name: 'x', description: 'd' }, '---\nname: agent\ndescription: already an agent skill\n---\nbody')), null, 'it has frontmatter');
  assert.equal(readNodusPackage(pkg('nomanifest', null)), null);
  assert.equal(readNodusPackage(pkg('broken', '{ not json')), null);
  assert.equal(readNodusPackage(pkg('nodesc', { name: 'x' })), null, 'a manifest without a description cannot make a usable one');
  assert.equal(readNodusPackage(path.join(root, 'missing')), null);
});

/** A vault with one ordinary skill and a source in the Nodus layout: a pure prompt, one that needs Nodus, one that is an agent skill. */
function world(t) {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own']);
  const nodus = path.join(root, 'nodus');
  nodusSkill(path.join(nodus, 'prompt'), { name: 'Action Planner', description: 'Turn a goal into priorities and steps.', category: 'Planning and productivity', capabilities: [], tools: [] });
  nodusSkill(path.join(nodus, 'bound'), { name: 'Legalize', description: 'Find laws.', capabilities: ['nodus:legal'], tools: [] });
  write(path.join(nodus, 'normal', 'SKILL.md'), '---\nname: normal\ndescription: an ordinary skill\n---\nbody\n');
  nodusSkill(path.join(nodus, 'bare'), null);   // no frontmatter and no manifest: nothing to adapt from
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', nodus, '--name', 'nodus'], { home, env }).code, 0);
  const view = path.join(home, '.agentforge', 'merged-skills');
  return { root, home, env, vault, nodus, view };
}

test('repo sync adapts a Nodus prompt skill, leaves out one that needs Nodus, and never edits the source', (t) => {
  const { home, env, nodus, view } = world(t);
  const sourceBefore = snapshot(nodus);

  const preview = cli(['repo', 'sync', '--no-fetch', '--dry-run'], { home, env });
  assert.equal(preview.code, 0, preview.err);
  assert.match(preview.out, /would adapt 1 Nodus-format skill/);
  assert.match(preview.out, /bound: .*nodus:legal/);
  assert.ok(!fs.existsSync(path.join(home, '.agentforge', 'adapted')), 'a dry run writes no adapted copies');
  assert.ok(!fs.existsSync(view));

  const real = cli(['repo', 'sync', '--no-fetch'], { home, env });
  assert.equal(real.code, 0, real.err);
  assert.match(real.out, /adapted 1 Nodus-format skill/);
  assert.deepEqual(fs.readdirSync(view).sort(), ['bare', 'normal', 'own', 'prompt'], 'prompt is in, bound is out, an agent skill is untouched');

  const text = fs.readFileSync(path.join(view, 'prompt', 'SKILL.md'), 'utf8');
  assert.match(text, /^---\r?\nname: prompt\r?\ndescription: >-\r?\n  Turn a goal into priorities and steps\./, 'name is the folder name, description comes from skill.json');
  assert.match(text, /Respond in the user's language\./, 'the instructions are kept');
  assert.equal(fs.readFileSync(path.join(nodus, 'prompt', 'SKILL.md'), 'utf8').startsWith('---'), false, 'the source still has no frontmatter');
  assert.deepEqual(snapshot(nodus), sourceBefore, 'the source is byte for byte what it was');

  const again = cli(['repo', 'sync', '--no-fetch'], { home, env });
  assert.equal(again.code, 0, again.err);
  assert.deepEqual(fs.readdirSync(view).sort(), ['bare', 'normal', 'own', 'prompt'], 'a second build gives the same library');
});

test('doctor: an adapted skill no longer fails the tool rules, and one with no manifest still does', (t) => {
  const { home, env, root } = world(t);
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  assert.equal(cli(['link', '--path', project, '--target', 'codex'], { home, env }).code, 0);
  const report = JSON.parse(cli(['doctor', '--path', project, '--json'], { home, env }).out);
  const broken = report.library.findings.filter((f) => f.code === 'NO_FRONTMATTER').map((f) => f.message.split(':')[0]);
  assert.deepEqual(broken, ['bare'], 'only the skill nothing could be built for');
});

test('an adapted skill delivered as a copy is not called the owner\'s own version', (t) => {
  const { home, env, root } = world(t);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  assert.equal(cli(['link', '--path', project, '--target', 'codex', '--link', 'copy'], { home, env }).code, 0);
  const r = cli(['explain', 'prompt', '--path', project, '--target', 'codex', '--json'], { home, env });
  const delivery = JSON.parse(r.out).steps.find((s) => s.id === 'delivery');
  assert.equal(delivery.status, 'ok', delivery.summary);
});

test('set suggest counts an adapted skill by the description and category it will have', (t) => {
  const { home, env } = world(t);
  const groups = JSON.parse(cli(['set', 'suggest', '--json'], { home, env }).out).groups;
  const planning = groups.find((g) => g.name === 'Planning and productivity');
  assert.ok(planning, 'the category from skill.json is a category');
  assert.equal(planning.chars, 'Turn a goal into priorities and steps.'.length);
});

test('explain: an adapted skill reaches Codex once built, says to rebuild before that, and a Nodus-bound one is lost at merge with the reason', (t) => {
  const { home, env, root } = world(t);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  const explain = (skill) => { const r = cli(['explain', skill, '--path', project, '--target', 'codex', '--json'], { home, env }); return { ...r, report: JSON.parse(r.out) }; };
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  assert.equal(cli(['link', '--path', project, '--target', 'codex'], { home, env }).code, 0);

  const built = explain('prompt');
  assert.equal(built.code, 0, built.out);
  assert.match(built.report.steps.find((s) => s.id === 'merge').summary, /adapted/);

  const bound = explain('bound');
  assert.equal(bound.code, 1);
  assert.equal(bound.report.lostAt, 'merge');
  assert.match(bound.report.steps.find((s) => s.id === 'merge').summary, /nodus:legal/);

  // A skill added to the source after the last build: it will be adapted, but the library on disk is not rebuilt yet.
  nodusSkill(path.join(root, 'nodus', 'later'), { name: 'Later', description: 'Added later.', capabilities: [], tools: [] });
  const later = explain('later');
  assert.equal(later.code, 1);
  assert.equal(later.report.lostAt, 'delivery', 'the library on disk does not have it yet');
  assert.deepEqual(later.report.steps.find((s) => s.id === 'delivery').fix, ['repo', 'sync', '--no-fetch']);
});
