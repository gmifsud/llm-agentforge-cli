'use strict';
/**
 * The change kinds tidy.apply and tidy.undo: tidy the skills folders of a repository's worktrees once the home folder
 * provides the skills, and put it all back. Preview plans and writes nothing; apply re-plans and carries the fresh
 * plan out; undo reads the manifest the core wrote.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { WriteService } = require('../dashboard/server/write-service');
const { inspectDestination } = require('../src/infra/fs-inspect');
const { mkLink } = require('./helpers');
const { fixture, contentSnapshot } = require('./dashboard-fixtures');

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const said = (preview) => JSON.stringify(preview.lines);
const text = (preview) => preview.lines.map(l => l.text).join('\n');
/** The folder every Codex session of this home reads: a link to the library. */
function userLevel(svc, homedir) {
  fs.mkdirSync(path.join(homedir, '.codex'), { recursive: true });
  mkLink(svc.paths.mergedSkills, path.join(homedir, '.codex', 'skills'));
}

/**
 * The dashboard fixture's project becomes a repository with two worktrees. The home folder's Codex skills are a link
 * to the library, so tidying is allowed. The project's own Codex folder is a link to the library; worktree `plain`
 * holds a plain folder with frontend-design (identical to the library's) and browser-testing (edited).
 */
function world(t) {
  const f = fixture(t);
  const svc = new WriteService(f.options);
  userLevel(svc, f.homedir);
  const codexSkills = path.join(f.project, '.codex', 'skills');
  fs.rmSync(codexSkills, { recursive: true, force: true });
  mkLink(svc.paths.mergedSkills, codexSkills);
  git(f.project, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(f.project, '.gitignore'), '.claude\n.codex\nCLAUDE.md\n');
  git(f.project, 'add', '.gitignore'); git(f.project, 'commit', '-q', '-m', 'init');
  const plain = path.join(f.root, 'project-plain');
  git(f.project, 'worktree', 'add', '-q', '-b', 'plain', plain);
  const folder = path.join(plain, '.codex', 'skills');
  fs.mkdirSync(path.join(folder, 'frontend-design'), { recursive: true });
  fs.copyFileSync(path.join(f.vault, 'frontend-design', 'SKILL.md'), path.join(folder, 'frontend-design', 'SKILL.md'));
  fs.mkdirSync(path.join(folder, 'browser-testing'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'browser-testing', 'SKILL.md'), '---\nname: browser-testing\ndescription: edited by the owner\n---\nmy own steps\n');
  const projectId = svc.projects()[0].id;
  return { ...f, svc, projectId, plain, folder, codexSkills };
}

test('tidy.apply: preview reads only and ignores a forged plan; apply re-plans, then moves and unlinks', t => {
  const w = world(t);
  const before = contentSnapshot(w.root);
  const preview = w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex', plan: { forged: true } } });
  assert.equal(preview.ok, true, JSON.stringify(preview.conflicts));
  assert.deepEqual(contentSnapshot(w.root), before, 'a preview writes nothing');
  assert.deepEqual(preview.args, { projectId: w.projectId, target: 'codex' }, 'only the project and the agent are carried forward');
  assert.ok(preview.lines.some(l => l.tone === 'remove' && /Unlink/.test(l.text) && /1 worktree/.test(l.text)), said(preview));
  assert.ok(preview.lines.some(l => l.tone === 'change' && /Move/.test(l.text) && /frontend-design/.test(l.text) && !/browser-testing/.test(l.text)), said(preview));
  assert.ok(preview.lines.some(l => /Leave/.test(l.text) && /browser-testing/.test(l.text) && /edited/.test(l.text)), said(preview));
  assert.ok(preview.lines.some(l => l.tone === 'note' && /Undo/.test(l.text)), said(preview));
  assert.ok(!fs.existsSync(w.svc.paths.tidiedDir), 'preview did not apply');

  const [result] = w.svc.apply([{ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex', plan: { forged: true } } }]).results;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(inspectDestination(w.codexSkills).kind, 'missing', 'the link is gone');
  assert.ok(fs.existsSync(path.join(w.svc.paths.mergedSkills, 'frontend-design', 'SKILL.md')), 'the link target is untouched');
  assert.ok(!fs.existsSync(path.join(w.folder, 'frontend-design')), 'the identical skill moved');
  assert.ok(fs.existsSync(path.join(w.folder, 'browser-testing', 'SKILL.md')), 'the edited skill stays');
  const tidied = fs.readdirSync(w.svc.paths.tidiedDir);
  assert.equal(tidied.length, 1);
  assert.ok(fs.existsSync(path.join(w.svc.paths.tidiedDir, tidied[0], 'manifest.json')));
});

test('tidy.undo: puts the link and the moved skill back; a second undo is refused', t => {
  const w = world(t);
  assert.equal(w.svc.apply([{ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } }]).results[0].status, 'applied');

  const preview = w.svc.preview({ kind: 'tidy.undo', args: { id: 'last' } });
  assert.equal(preview.ok, true, JSON.stringify(preview.conflicts));
  assert.deepEqual(preview.args, { id: 'last' }, 'last stays last in the args');
  assert.ok(preview.lines.some(l => l.text.includes(fs.readdirSync(w.svc.paths.tidiedDir)[0])), 'the preview says which tidy last is now: ' + said(preview));
  const [result] = w.svc.apply([{ kind: 'tidy.undo', args: { id: 'last' } }]).results;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.equal(inspectDestination(w.codexSkills).kind, 'link', 'the link is back');
  assert.ok(fs.existsSync(path.join(w.folder, 'frontend-design', 'SKILL.md')), 'the moved skill is back');
  assert.ok(fs.existsSync(path.join(w.folder, 'browser-testing', 'SKILL.md')));

  const again = w.svc.preview({ kind: 'tidy.undo', args: {} });
  assert.equal(again.ok, false);
  assert.match(again.conflicts.join(' '), /already undone/);
  const [second] = w.svc.apply([{ kind: 'tidy.undo', args: {} }]).results;
  assert.equal(second.status, 'refused');
  assert.match(second.message, /already undone/);
});

test('tidy.undo: with nothing tidied there is nothing to undo; an unknown id is refused', t => {
  const w = world(t);
  const none = w.svc.preview({ kind: 'tidy.undo', args: {} });
  assert.equal(none.ok, false);
  assert.deepEqual(none.conflicts, ['There is no tidy to undo.']);
  fs.mkdirSync(path.join(w.svc.paths.tidiedDir, 'no-manifest'), { recursive: true });
  assert.deepEqual(w.svc.preview({ kind: 'tidy.undo', args: {} }).conflicts, ['There is no tidy to undo.'], 'a folder without manifest.json does not count');
  const ghost = w.svc.preview({ kind: 'tidy.undo', args: { id: 'ghost' } });
  assert.equal(ghost.ok, false);
  assert.match(ghost.conflicts.join(' '), /ghost/);
  assert.equal(w.svc.preview({ kind: 'tidy.undo', args: { id: '..' } }).ok, false);
});

test('tidy.undo: last is the last directory in sort order that holds a manifest', t => {
  const w = world(t);
  for (const [id, status] of [['2026-01-01', 'applied'], ['2026-02-01', 'undone'], ['2026-03-01-empty', null]]) {
    const dir = path.join(w.svc.paths.tidiedDir, id);
    fs.mkdirSync(dir, { recursive: true });
    if (status) fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ id, status, entries: [] }));
  }
  const last = w.svc.preview({ kind: 'tidy.undo', args: { id: 'last' } });
  assert.equal(last.ok, false);
  assert.deepEqual(last.conflicts, ['Tidy 2026-02-01 was already undone.']);
  assert.equal(w.svc.preview({ kind: 'tidy.undo', args: { id: '2026-01-01' } }).ok, true);
});

test('tidy.undo: last is resolved again at apply; a specific id stays that id', t => {
  const w = world(t);
  const tidied = w.svc.paths.tidiedDir;
  const manifestAt = (id, status) => {
    fs.mkdirSync(path.join(tidied, id), { recursive: true });
    fs.writeFileSync(path.join(tidied, id, 'manifest.json'), JSON.stringify({ id, status, entries: [] }));
  };
  manifestAt('2026-01-01', 'applied');
  const preview = w.svc.preview({ kind: 'tidy.undo', args: { id: 'last' } });
  assert.deepEqual(preview.args, { id: 'last' });
  assert.ok(preview.lines.some(l => l.text.includes('2026-01-01')), said(preview));
  assert.deepEqual(w.svc.preview({ kind: 'tidy.undo', args: { id: '2026-01-01' } }).args, { id: '2026-01-01' });
  manifestAt('2026-02-01', 'applied');   // made after the preview
  assert.equal(w.svc.apply([{ kind: 'tidy.undo', args: preview.args }]).results[0].status, 'applied');
  const status = id => JSON.parse(fs.readFileSync(path.join(tidied, id, 'manifest.json'), 'utf8')).status;
  assert.equal(status('2026-02-01'), 'undone', 'the tidy that last means at apply time');
  assert.equal(status('2026-01-01'), 'applied');
});

test('tidy.apply: a tidy with nothing to remove or move is ok, says so, and records nothing', t => {
  const w = world(t);
  assert.equal(w.svc.apply([{ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } }]).results[0].status, 'applied');
  const [first] = fs.readdirSync(w.svc.paths.tidiedDir);
  const before = contentSnapshot(w.root);

  const preview = w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } });
  assert.equal(preview.ok, true, JSON.stringify(preview.conflicts));
  assert.deepEqual(preview.conflicts, []);
  assert.ok(preview.lines.some(l => /nothing to tidy/.test(l.text)), said(preview));
  assert.ok(!preview.lines.some(l => /Undo puts/.test(l.text)), said(preview));
  const [result] = w.svc.apply([{ kind: 'tidy.apply', args: preview.args }]).results;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  assert.match(result.lines.map(l => l.text).join(' '), /nothing to tidy/i);
  assert.deepEqual(contentSnapshot(w.root), before, 'nothing changed and no manifest was written');
  assert.deepEqual(fs.readdirSync(w.svc.paths.tidiedDir), [first], 'the empty tidy did not become last');
  assert.equal(w.svc.preview({ kind: 'tidy.undo', args: {} }).ok, true, 'the real tidy can still be undone');
});

test('tidy.apply: a repository with no other worktrees has nothing to tidy', t => {
  const f = fixture(t);
  const svc = new WriteService(f.options);
  userLevel(svc, f.homedir);
  const preview = svc.preview({ kind: 'tidy.apply', args: { projectId: svc.projects()[0].id, target: 'codex' } });
  assert.equal(preview.ok, false);
  assert.match(preview.conflicts.join(' '), /nothing to tidy/);
  const [result] = svc.apply([{ kind: 'tidy.apply', args: { projectId: svc.projects()[0].id, target: 'codex' } }]).results;
  assert.equal(result.status, 'refused');
});

test('tidy.apply: with no user-level folder the refusal is a conflict, not an error', t => {
  const w = world(t);
  fs.rmSync(path.join(w.homedir, '.codex', 'skills'), { recursive: true, force: true });
  const preview = w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } });
  assert.equal(preview.ok, false);
  assert.match(preview.conflicts.join(' '), /The home folder is not managed yet\. Wire Codex in your home folder first\./);
  assert.equal(w.svc.apply([{ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } }]).results[0].status, 'refused');
});

test('tidy.apply: an unknown agent or project is refused', t => {
  const w = world(t);
  assert.equal(w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'nope' } }).ok, false);
  assert.equal(w.svc.preview({ kind: 'tidy.apply', args: { projectId: 'nope', target: 'codex' } }).ok, false);
});

test('tidy.apply: a long list of names is a count, at most twenty are spelled out', t => {
  const w = world(t);
  for (let i = 0; i < 25; i++) {
    const dir = path.join(w.folder, `mine-${String(i).padStart(2, '0')}`);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: mine-${i}\ndescription: mine\n---\n`);
  }
  const preview = w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } });
  assert.equal(preview.ok, true, JSON.stringify(preview.conflicts));
  const yours = preview.lines.find(l => /your own/i.test(l.text) || /so it is yours/.test(l.text));
  assert.ok(yours, said(preview));
  assert.match(yours.text, /25/);
  assert.ok(!/mine-00/.test(yours.text), 'the names are not spelled out: ' + yours.text);
  for (const l of preview.lines) assert.ok((l.text.match(/mine-\d\d/g) || []).length <= 20, l.text);
});

test('tidy.apply: the project and the tidied folder on different drives warn once that moves copy', { skip: process.platform !== 'win32' }, t => {
  const w = world(t);
  const drive = (p) => path.parse(path.resolve(p)).root[0].toUpperCase();
  const other = ['C', 'D', 'E', 'Z'].find(d => d !== drive(w.project));
  w.svc.paths = { ...w.svc.paths, tidiedDir: `${other}:\\agentforge-tidied-test` };
  const preview = w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } });
  assert.equal(preview.ok, true, JSON.stringify(preview.conflicts));
  assert.equal(preview.lines.filter(l => l.tone === 'warn' && /across drives/.test(l.text)).length, 1, said(preview));
});

test('tidy.apply: on the same drive there is no cross-drive warning', t => {
  const w = world(t);
  const preview = w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } });
  assert.ok(!preview.lines.some(l => /across drives/.test(l.text)), text(preview));
});

test('tidy.apply: with nothing to move there is no cross-drive warning', { skip: process.platform !== 'win32' }, t => {
  const w = world(t);
  assert.equal(w.svc.apply([{ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } }]).results[0].status, 'applied');
  const drive = (p) => path.parse(path.resolve(p)).root[0].toUpperCase();
  const other = ['C', 'D', 'E', 'Z'].find(d => d !== drive(w.project));
  w.svc.paths = { ...w.svc.paths, tidiedDir: `:\\agentforge-tidied-test` };
  const preview = w.svc.preview({ kind: 'tidy.apply', args: { projectId: w.projectId, target: 'codex' } });
  assert.ok(preview.lines.some(l => /nothing to tidy/.test(l.text)), text(preview));
  assert.ok(!preview.lines.some(l => /across drives/.test(l.text)), text(preview));
});
