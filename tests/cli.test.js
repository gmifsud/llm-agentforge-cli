'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('../src/cli/main');
const { inspectDestination } = require('../src/infra/fs-inspect');
const { tempRoot, makeVault, mkLink, snapshot } = require('./helpers');

const REPO = path.resolve(__dirname, '..');

function sink() { let s = ''; return { write: (x) => { s += x; return true; }, text: () => s, isTTY: false }; }

function cli(argv, { home, cwd, env = {}, git } = {}) {
  const out = sink(); const err = sink();
  const code = run(argv, { env: { NO_COLOR: '1', ...env }, homedir: home, scriptDir: REPO, stdout: out, stderr: err, cwd, git });
  return { code, out: out.text(), err: err.text() };
}

test('init --dry-run writes nothing; init writes doc, link and gitignore; doctor passes', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['a', 'b']);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);

  const before = snapshot(root);
  const dry = cli(['init', '--path', project, '--vault', vault, '--name', 'demo', '--build', 'pnpm build && pnpm test', '--dry-run'], { home });
  assert.equal(dry.code, 0, dry.err);
  assert.match(dry.out, /\(dry\) would write/);
  assert.deepEqual(snapshot(root), before);

  const real = cli(['init', '-Path', project, '-VaultRoot', vault, '-Name', 'demo', '-BuildCmd', 'pnpm build && pnpm test'], { home });
  assert.equal(real.code, 0, real.err);
  const doc = fs.readFileSync(path.join(project, 'CLAUDE.md'), 'utf8');
  assert.match(doc, /# demo/);
  assert.match(doc, /pnpm build && pnpm test/);
  assert.equal(inspectDestination(path.join(project, '.claude', 'skills')).kind, 'link');
  assert.match(fs.readFileSync(path.join(project, '.gitignore'), 'utf8'), /\.claude\/skills/);

  const again = cli(['init', '--path', project, '--vault', vault], { home });
  assert.equal(again.code, 0);
  assert.match(again.out, /already exists|up to date/);

  const doc2 = cli(['doctor', '--path', project, '--vault', vault, '--json'], { home });
  assert.equal(doc2.code, 0, doc2.err);
  const report = JSON.parse(doc2.out);
  assert.equal(report.vault.skills, 2);
  assert.equal(report.targets.find((x) => x.id === 'claude').linkHealth, 'link');
});

test('doctor reports whether skills can be invoked: rule problems, listing budget, personal shadowing', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = path.join(root, 'vault');
  const write = (dir, text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'SKILL.md'), text); };
  write(path.join(vault, 'good'), `---\nname: good\ndescription: ${'d'.repeat(60)}\n---\n`);
  write(path.join(vault, 'wrong-folder'), '---\nname: something-else\ndescription: d\n---\n');
  write(path.join(vault, 'tdd'), `---\nname: tdd\ndescription: ${'d'.repeat(60)}\n---\n`);
  write(path.join(home, '.claude', 'skills', 'tdd'), '---\nname: tdd\ndescription: mine\n---\n');
  fs.mkdirSync(path.join(home, '.agentforge'));
  fs.writeFileSync(path.join(home, '.agentforge', 'config.json'), JSON.stringify({ listingBudgetChars: 100 }));

  const json = JSON.parse(cli(['doctor', '--path', root, '--vault', vault, '--json'], { home }).out);
  assert.equal(json.library.skills, 3);
  assert.deepEqual(json.library.findings.map((f) => `${f.skill}:${f.code}`), ['something-else:NAME_MISMATCH']);
  assert.deepEqual({ fits: json.library.budget.fits, dropped: json.library.budget.dropped }, { fits: false, dropped: 1 });
  assert.deepEqual(json.library.shadows.map((s) => `${s.tool}:${s.name}`), ['claude:tdd']);

  const text = cli(['doctor', '--path', root, '--vault', vault], { home });
  assert.equal(text.code, 0, 'health findings inform; they do not fail doctor');
  assert.match(text.out, /1 will not load in some tools/);
  assert.match(text.out, /at least 1 of 3 descriptions will not be shown/);
  assert.match(text.out, /tdd: your personal claude skill .* takes precedence/);
});

test('doctor counts a vault that mixes ordinary skill folders with a linked one', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['a', 'b']);
  const elsewhere = makeVault(root, 'elsewhere', ['linked-skill']);
  mkLink(path.join(elsewhere, 'linked-skill'), path.join(vault, 'linked-skill'));
  const report = JSON.parse(cli(['doctor', '--path', root, '--vault', vault, '--json'], { home }).out);
  assert.equal(report.vault.skills, 3, 'two folders plus one link, not just the link');
  assert.equal(report.vault.viewLinks, 1);
});

test('link into a project already linked to another vault exits 3 and changes nothing', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const oldVault = makeVault(root, 'old', ['x']);
  const newVault = makeVault(root, 'new', ['x', 'y']);
  const project = path.join(root, 'proj');
  fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
  mkLink(oldVault, path.join(project, '.claude', 'skills'));
  const before = snapshot(root);
  const r = cli(['link', '--path', project, '--vault', newVault], { home });
  assert.equal(r.code, 3);
  assert.match(r.err, /another source/);
  assert.deepEqual(snapshot(root), before);
});

test('init --target all writes AGENTS.md once and links four folders', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['a']);
  const project = path.join(root, 'proj');
  const r = cli(['init', '--path', project, '--vault', vault, '--target', 'all'], { home });
  assert.equal(r.code, 0, r.err);
  for (const d of ['.claude', '.codex', '.agents', '.gemini']) assert.equal(inspectDestination(path.join(project, d, 'skills')).kind, 'link', d);
  for (const f of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md']) assert.ok(fs.existsSync(path.join(project, f)), f);
});

test('repo add/list/sync --no-fetch builds the view; doctor then uses it; remove keeps local source', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own', 'tdd']);
  const ext = makeVault(root, 'ext', ['tdd', 'extra']);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  const env = { AGENTFORGE_VAULT_ROOT: vault };

  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  const list = cli(['repo', 'list', '--json'], { home, env });
  assert.equal(JSON.parse(list.out)[0].skills, 2);

  const dry = cli(['repo', 'sync', '--no-fetch', '--dry-run'], { home, env });
  assert.equal(dry.code, 0, dry.err);
  assert.ok(!fs.existsSync(path.join(home, '.agentforge', 'merged-skills')));

  const sync = cli(['repo', 'sync', '--no-fetch'], { home, env });
  assert.equal(sync.code, 0, sync.err);
  assert.match(sync.out, /tdd: kept vault, dropped ext/);
  const view = path.join(home, '.agentforge', 'merged-skills');
  assert.deepEqual(fs.readdirSync(view).sort(), ['extra', 'own', 'tdd']);

  // deploy from the view (no env override → merged-view since repos.json exists)
  const init = cli(['init', '--path', project], { home });
  assert.equal(init.code, 0, init.err);
  assert.match(init.out, /merged-view/);
  const doc = cli(['doctor', '--path', project, '--json'], { home });
  assert.equal(JSON.parse(doc.out).vault.skills, 3);

  assert.equal(cli(['repo', 'remove', 'ext'], { home, env }).code, 0);
  assert.ok(fs.existsSync(path.join(ext, 'extra', 'SKILL.md')), 'local source untouched');
});

test('with AGENTFORGE_VAULT_ROOT set, init and link wire the library when sources are registered; --vault still wins', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own']);
  const ext = makeVault(root, 'ext', ['extra']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  const view = path.join(home, '.agentforge', 'merged-skills');

  const fresh = path.join(root, 'fresh'); fs.mkdirSync(fresh);
  const init = cli(['init', '--path', fresh], { home, env });
  assert.equal(init.code, 0, init.err);
  assert.match(init.out, /merged-skills \(merged-view\)/);
  assert.match(init.out, /AGENTFORGE_VAULT_ROOT .*primary vault for "repo sync".*--vault/);
  assert.deepEqual(fs.readdirSync(path.join(fresh, '.claude', 'skills')).sort(), ['extra', 'own'], 'the registered source reaches the project');
  assert.equal(fs.realpathSync(path.join(fresh, '.claude', 'skills')), fs.realpathSync(view));

  const alone = path.join(root, 'alone'); fs.mkdirSync(alone);
  const explicit = cli(['init', '--path', alone, '--vault', vault], { home, env });
  assert.equal(explicit.code, 0, explicit.err);
  assert.deepEqual(fs.readdirSync(path.join(alone, '.claude', 'skills')), ['own'], '--vault wires the vault alone');
  assert.doesNotMatch(explicit.out, /primary vault for "repo sync"/);

  // A project already wired to the vault is not repointed behind the owner's back.
  const before = snapshot(alone);
  const link = cli(['link', '--path', alone], { home, env });
  assert.equal(link.code, 3, link.err);
  assert.match(link.err, /--force/);
  assert.deepEqual(snapshot(alone), before);
});

/** A home with a vault, one registered source ('extra' is only in it) and a built library. */
function libraryHome(t) {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own']);
  const ext = makeVault(root, 'ext', ['extra']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  const doctor = () => {
    const r = cli(['doctor', '--path', project, '--json'], { home, env });
    const report = JSON.parse(r.out);
    return { report, wiring: (id) => report.targets.find((x) => x.id === id).wiring, text: () => cli(['doctor', '--path', project], { home, env }).out };
  };
  return { root, home, vault, ext, env, project, doctor };
}

test('doctor says what each skills folder is: library, vault-only, unrelated, partial, copy; and writes nothing', (t) => {
  const { root, home, vault, env, project, doctor } = libraryHome(t);
  const skillsOf = (dot) => path.join(project, dot, 'skills');
  const plainFolder = (dot, entries) => { fs.mkdirSync(skillsOf(dot), { recursive: true }); for (const [n, body] of Object.entries(entries)) { fs.mkdirSync(path.dirname(path.join(skillsOf(dot), n)), { recursive: true }); fs.writeFileSync(path.join(skillsOf(dot), n), body); } };

  assert.equal(cli(['link', '--path', project, '--target', 'codex'], { home, env }).code, 0);          // library link
  assert.equal(cli(['link', '--path', project, '--target', 'gemini', '--vault', vault], { home, env }).code, 0); // vault only
  plainFolder('.claude', { 'a.zip': 'z', 'notes.txt': 'n', 'mine/SKILL.md': '---\nname: mine\n---\n' });          // unrelated
  plainFolder('.cursor', { 'own/SKILL.md': '---\nname: own\n---\n' });                                            // partial
  assert.equal(cli(['link', '--path', project, '--target', 'generic', '--link', 'copy'], { home, env }).code, 0); // fresh copy

  const before = snapshot(root);
  const { report, wiring, text } = doctor();
  assert.deepEqual(snapshot(root), before, 'doctor writes nothing');

  assert.deepEqual([wiring('codex').kind, wiring('codex').mark, wiring('codex').fix], ['library-link', '✓', null]);
  assert.deepEqual([wiring('gemini').kind, wiring('gemini').mark], ['vault-link', '!']);
  assert.deepEqual(wiring('gemini').fix, ['link', '--path', project, '--target', 'gemini', '--force']);
  assert.deepEqual([wiring('claude').kind, wiring('claude').mark], ['unrelated-directory', '!']);
  assert.equal(wiring('claude').detail.entries, 3);
  assert.equal(wiring('claude').detail.shared, 0);
  assert.deepEqual(wiring('claude').fix, ['link', '--path', project, '--target', 'claude']);
  assert.deepEqual([wiring('cursor').kind, wiring('cursor').mark], ['partial-directory', '!']);
  assert.equal(wiring('cursor').detail.incoming, 1, 'the library skill the folder lacks');
  assert.deepEqual([wiring('generic').kind, wiring('generic').mark], ['copy', '~']);
  for (const id of ['claude', 'cursor', 'gemini']) assert.ok(!wiring(id).fix.includes('--no-preserve'));
  assert.equal(report.targets.find((x) => x.id === 'claude').linkHealth, 'directory (3 entries)', 'linkHealth keeps its old text');

  assert.deepEqual(report.notIncluded, { skills: 1, sources: 1, names: ['extra'] });
  const out = text();
  assert.match(out, /1 skill from 1 injected repo is not included/);
  assert.match(out, /claude\s+doc:.\s+link:!\s+unrelated folder/);
  assert.match(out, /gemini\s+doc:.\s+link:!\s+link to the vault only/);
  assert.match(out, /fix: agentforge link --path \S+ --target gemini --force/);
  assert.match(out, /use a set/, 'reaching a project is not the same as fitting the listing budget');
  assert.equal(report.ok, true, 'wiring findings inform; they do not fail doctor');
});

test('doctor: a stale copy is flagged and its fix refreshes it; a set link is a tick', (t) => {
  const { home, vault, env, project, doctor } = libraryHome(t);
  assert.equal(cli(['link', '--path', project, '--target', 'generic', '--link', 'copy'], { home, env }).code, 0);
  assert.equal(doctor().wiring('generic').mark, '~');
  fs.writeFileSync(path.join(vault, 'own', 'SKILL.md'), '---\nname: own\ndescription: changed\n---\n');
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  const stale = doctor().wiring('generic');
  assert.deepEqual([stale.kind, stale.mark, stale.detail.copyState], ['copy', '!', 'stale']);
  assert.deepEqual(stale.fix, ['link', '--path', project, '--target', 'generic', '--link', 'copy']);

  assert.equal(cli(['set', 'create', 'small', '--include', 'skill:own'], { home, env }).code, 0);
  assert.equal(cli(['link', '--path', project, '--target', 'codex', '--set', 'small'], { home, env }).code, 0);
  const set = doctor().wiring('codex');
  assert.deepEqual([set.kind, set.mark, set.fix], ['set-link', '✓', null]);
});

test('the fix doctor prints for an unrelated folder keeps every file and leaves doctor with nothing more to say', (t) => {
  const { home, env, project, doctor } = libraryHome(t);
  const skills = path.join(project, '.claude', 'skills');
  fs.mkdirSync(path.join(skills, 'mine'), { recursive: true });
  fs.writeFileSync(path.join(skills, 'mine', 'SKILL.md'), '---\nname: mine\n---\nMY OWN');
  fs.writeFileSync(path.join(skills, 'notes.zip'), 'zip');
  const mine = snapshot(skills);

  const before = doctor().wiring('claude');
  assert.equal(before.kind, 'unrelated-directory');
  const preview = cli([...before.fix, '--dry-run'], { home, env });
  assert.equal(preview.code, 0, preview.err);
  assert.deepEqual(snapshot(skills), mine, 'a preview writes nothing');

  const run = cli(before.fix, { home, env });
  assert.equal(run.code, 0, run.err);
  assert.equal(fs.readFileSync(path.join(skills, 'mine', 'SKILL.md'), 'utf8').endsWith('MY OWN'), true);
  assert.equal(fs.readFileSync(path.join(skills, 'notes.zip'), 'utf8'), 'zip');
  assert.ok(fs.existsSync(path.join(skills, 'extra', 'SKILL.md')) && fs.existsSync(path.join(skills, 'own', 'SKILL.md')), 'the library skills arrived');

  const after = doctor().wiring('claude');
  assert.deepEqual([after.kind, after.mark, after.fix], ['copy', '~', null], 'known as a copy now, not unrelated');
  assert.equal(after.detail.names, 2, 'it owns the two skills it copied, not the owner\'s');

  const again = cli(['link', '--path', project, '--target', 'claude'], { home, env });
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /nothing to merge|up to date/);
});

test('doctor: with no registered source a link to the vault is correct, and nothing is reported as missing', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['own']);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['link', '--path', project, '--target', 'claude'], { home, env }).code, 0);
  const report = JSON.parse(cli(['doctor', '--path', project, '--json'], { home, env }).out);
  const claude = report.targets.find((x) => x.id === 'claude').wiring;
  assert.deepEqual([claude.kind, claude.mark, claude.fix], ['vault-link', '✓', null]);
  assert.equal(report.notIncluded, null);
});

test('link --user wires the folder every project of one agent reads, keeps what is there, and writes no .gitignore', (t) => {
  const { root, home, env } = libraryHome(t);
  assert.equal(cli(['set', 'create', 'small', '--include', 'skill:own'], { home, env }).code, 0);
  const personal = path.join(home, '.agents', 'skills');
  fs.mkdirSync(path.join(personal, 'mine'), { recursive: true });
  fs.writeFileSync(path.join(personal, 'mine', 'SKILL.md'), '---\nname: mine\n---\nMY OWN');
  const before = snapshot(root);

  const preview = cli(['link', '--user', '--target', 'generic', '--set', 'small', '--dry-run'], { home, env });
  assert.equal(preview.code, 0, preview.err);
  assert.match(preview.out, new RegExp(`merge 1 missing entr`.replace('merge', 'would merge')));
  assert.deepEqual(snapshot(root), before, 'a preview writes nothing');

  const run = cli(['link', '--user', '--target', 'generic', '--set', 'small'], { home, env });
  assert.equal(run.code, 0, run.err);
  assert.ok(fs.existsSync(path.join(personal, 'own', 'SKILL.md')), 'the set\'s skill arrived');
  assert.ok(!fs.existsSync(path.join(personal, 'extra')), 'and only the set\'s');
  assert.equal(fs.readFileSync(path.join(personal, 'mine', 'SKILL.md'), 'utf8').endsWith('MY OWN'), true, 'the owner\'s skill is untouched');
  assert.ok(fs.existsSync(path.join(home, '.agents', '.agentforge-skills.json')), 'what it copied is recorded');
  assert.ok(!fs.existsSync(path.join(home, '.gitignore')), 'nothing is written to a .gitignore in the home folder');
  assert.ok(!fs.existsSync(path.join(home, 'AGENTS.md')), 'and no instruction file');
});

test('link --user never replaces the folder: --no-preserve is refused, and nothing in the home folder changes', (t) => {
  const { root, home, env } = libraryHome(t);
  const personal = path.join(home, '.agents', 'skills', 'mine');
  fs.mkdirSync(personal, { recursive: true });
  fs.writeFileSync(path.join(personal, 'SKILL.md'), '---\nname: mine\n---\nMY OWN');
  const before = snapshot(root);
  const r = cli(['link', '--user', '--target', 'generic', '--force', '--no-preserve'], { home, env });
  assert.equal(r.code, 2, r.out + r.err);
  assert.match(r.err, /no-preserve/);
  assert.deepEqual(snapshot(root), before);
});

test('link --user needs a target, refuses --path, and says the whole library is a lot for every session', (t) => {
  const { home, env, project } = libraryHome(t);
  assert.equal(cli(['link', '--user'], { home, env }).code, 2, 'which agent?');
  assert.equal(cli(['link', '--user', '--target', 'generic', '--path', project], { home, env }).code, 2, 'user level or a project, not both');
  const whole = cli(['link', '--user', '--target', 'generic', '--dry-run'], { home, env });
  assert.equal(whole.code, 0, whole.err);
  assert.match(whole.out, /every session|use a set/i);
});

test('link refuses a --path that is not an existing folder, and init refuses one that is a file; neither creates anything', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(home);
  const vault = makeVault(root, 'vault', ['a']);
  const project = path.join(root, 'proj'); fs.mkdirSync(project);
  fs.writeFileSync(path.join(root, 'a-file'), 'x');
  const before = snapshot(root);

  // A relative path is resolved against the folder the command runs from, so this one is proj/proj, which does not exist.
  const nested = cli(['link', '--path', 'proj', '--vault', vault], { home, cwd: project });
  assert.equal(nested.code, 2, nested.out + nested.err);
  assert.match(nested.err, /not an existing folder/);
  assert.match(nested.err, /proj[\\/]proj/);
  assert.equal(cli(['link', '--path', path.join(root, 'nope'), '--vault', vault, '--dry-run'], { home }).code, 2, 'also on a dry run');
  for (const command of ['link', 'init']) assert.equal(cli([command, '--path', path.join(root, 'a-file'), '--vault', vault], { home }).code, 2, `${command} on a file`);
  assert.deepEqual(snapshot(root), before, 'nothing was created');

  assert.equal(cli(['link', '--path', '.', '--vault', vault], { home, cwd: project }).code, 0, 'an existing folder still works');
  const fresh = cli(['init', '--path', path.join(root, 'new-project'), '--vault', vault], { home });
  assert.equal(fresh.code, 0, 'init may still start a project in a folder that does not exist yet');
});

test('repo sync --no-fetch builds kept copies and says so; with no rules it stays quiet about them', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(path.join(home, '.agentforge'), { recursive: true });
  const vault = makeVault(root, 'vault', ['tdd']);
  const ext = makeVault(root, 'ext', ['tdd']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  const quiet = cli(['repo', 'sync', '--no-fetch'], { home, env });
  assert.equal(quiet.code, 0, quiet.err);
  assert.doesNotMatch(quiet.out, /kept cop/);

  const { digestSkill } = require('../src/discovery/skill-digest');
  const rule = { name: 'tdd-ext', from: { skill: 'tdd', source: 'ext' }, description: 'The ext copy.', digest: digestSkill(path.join(ext, 'tdd')).digest, keptAt: 'now' };
  fs.writeFileSync(path.join(home, '.agentforge', 'config.json'), JSON.stringify({ kept: [rule, { ...rule, name: 'tdd-gone', from: { skill: 'tdd', source: 'nowhere' } }] }));
  const sync = cli(['repo', 'sync', '--no-fetch'], { home, env });
  assert.equal(sync.code, 0, sync.err);
  assert.match(sync.out, /kept copies: 1 built/);
  assert.match(sync.err + sync.out, /tdd-gone: kept copy not built \(original not found\)/);
  assert.ok(fs.existsSync(path.join(home, '.agentforge', 'kept', 'tdd-ext', 'SKILL.md')));
});

test('repo sync warns about a previous kept folder it could not remove, and still succeeds', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(path.join(home, '.agentforge'), { recursive: true });
  const vault = makeVault(root, 'vault', ['tdd']);
  const ext = makeVault(root, 'ext', ['tdd']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  const { digestSkill } = require('../src/discovery/skill-digest');
  const rule = { name: 'tdd-ext', from: { skill: 'tdd', source: 'ext' }, description: 'The ext copy.', digest: digestSkill(path.join(ext, 'tdd')).digest, keptAt: 'now' };
  fs.writeFileSync(path.join(home, '.agentforge', 'config.json'), JSON.stringify({ kept: [rule] }));
  assert.equal(cli(['repo', 'sync', '--no-fetch'], { home, env }).code, 0);
  const rmSync = fs.rmSync;
  t.mock.method(fs, 'rmSync', (p, o) => { if (/kept\.old-\d+$/.test(String(p))) throw new Error('EBUSY: resource busy'); return rmSync(p, o); });
  const sync = cli(['repo', 'sync', '--no-fetch'], { home, env });
  t.mock.restoreAll();
  assert.equal(sync.code, 0, sync.err);
  const old = path.join(home, '.agentforge', `kept.old-${process.pid}`);
  assert.match(sync.err + sync.out, /could not remove the previous kept copies/);
  assert.ok((sync.err + sync.out).includes(old));
  fs.rmSync(old, { recursive: true, force: true });
});

test('repo sync warns about a folder an earlier build left that agentforge cannot remove, and still succeeds', (t) => {
  const root = tempRoot(t);
  const home = path.join(root, 'home'); fs.mkdirSync(path.join(home, '.agentforge'), { recursive: true });
  const vault = makeVault(root, 'vault', ['tdd']);
  const ext = makeVault(root, 'ext', ['tdd']);
  const env = { AGENTFORGE_VAULT_ROOT: vault };
  assert.equal(cli(['repo', 'add', ext, '--name', 'ext'], { home, env }).code, 0);
  const { digestSkill } = require('../src/discovery/skill-digest');
  const rule = { name: 'tdd-ext', from: { skill: 'tdd', source: 'ext' }, description: 'The ext copy.', digest: digestSkill(path.join(ext, 'tdd')).digest, keptAt: 'now' };
  fs.writeFileSync(path.join(home, '.agentforge', 'config.json'), JSON.stringify({ kept: [rule] }));
  // No process can have this id: above Linux's pid_max limit, and odd where Windows ids are multiples of 4.
  const stale = path.join(home, '.agentforge', 'kept.staging-4194305');
  fs.mkdirSync(path.join(stale, 'half-copied'), { recursive: true });
  const sync = cli(['repo', 'sync', '--no-fetch'], { home, env });
  assert.equal(sync.code, 0, sync.err);
  assert.ok((sync.err + sync.out).includes(`an earlier build left ${stale}`), sync.err + sync.out);
  assert.ok(fs.existsSync(path.join(stale, 'half-copied')), 'a folder agentforge cannot prove it made is not removed');
});
