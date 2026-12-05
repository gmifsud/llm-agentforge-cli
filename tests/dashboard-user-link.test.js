'use strict';
/**
 * The change kind user.link: wire the home skills folder of one agent. It plans through the same core as
 * project.wire, with the home folder as the project. It merges into what is there and never replaces it,
 * whatever the request says about --no-preserve: that is not an argument of this kind.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { WriteService } = require('../dashboard/server/write-service');
const { setView } = require('../src/application/sets');
const { inspectDestination } = require('../src/infra/fs-inspect');
const { fixture, contentSnapshot } = require('./dashboard-fixtures');

const said = (preview) => JSON.stringify(preview.lines);

/** A home that already holds one personal skill for Codex. */
function homeWithMine(t) {
  const f = fixture(t);
  const mine = path.join(f.homedir, '.codex', 'skills', 'mine');
  fs.mkdirSync(mine, { recursive: true });
  fs.writeFileSync(path.join(mine, 'SKILL.md'), '---\nname: mine\ndescription: mine\n---\nmy own steps\n');
  return { ...f, svc: new WriteService(f.options), mine };
}

test('user.link: without a set it warns about the whole library, ignores noPreserve, and keeps the personal skill', t => {
  const w = homeWithMine(t);
  const before = contentSnapshot(w.root);
  const preview = w.svc.preview({ kind: 'user.link', args: { target: 'codex', set: null, noPreserve: true } });
  assert.equal(preview.ok, true, JSON.stringify(preview.conflicts));
  assert.ok(preview.lines.some(l => l.tone === 'warn' && /whole library/.test(l.text)), said(preview));
  assert.ok(!preview.lines.some(l => /no-preserve/.test(l.text)), said(preview));
  assert.ok(!preview.lines.some(l => l.tone === 'remove'), 'nothing is removed: ' + said(preview));
  assert.deepEqual(preview.args, { target: 'codex', set: null }, 'only target and set are carried forward');
  assert.deepEqual(contentSnapshot(w.root), before, 'a preview writes nothing');

  const [result] = w.svc.apply([{ kind: 'user.link', args: preview.args }]).results;
  assert.equal(result.status, 'applied', JSON.stringify(result));
  const skills = path.join(w.homedir, '.codex', 'skills');
  assert.ok(fs.existsSync(path.join(w.mine, 'SKILL.md')), 'the personal skill is still there');
  assert.equal(inspectDestination(skills).kind, 'directory', 'the folder is merged into, not replaced');
  for (const name of ['frontend-design', 'browser-testing']) assert.ok(fs.existsSync(path.join(skills, name, 'SKILL.md')), `${name} was added`);
});

test('user.link: a set that does not exist is refused and the conflict names it', t => {
  const w = homeWithMine(t);
  const preview = w.svc.preview({ kind: 'user.link', args: { target: 'codex', set: 'ghosts' } });
  assert.equal(preview.ok, false);
  assert.match(preview.conflicts.join(' '), /ghosts/);
  const [result] = w.svc.apply([{ kind: 'user.link', args: { target: 'codex', set: 'ghosts' } }]).results;
  assert.equal(result.status, 'refused');
  assert.ok(fs.existsSync(path.join(w.mine, 'SKILL.md')));
});

test('user.link: with a set it links from that set, with no whole-library warning', t => {
  const w = homeWithMine(t);
  const save = { kind: 'set.save', args: { name: 'ui', rules: [{ type: 'skill', value: 'frontend-design' }] } };
  assert.equal(w.svc.apply([{ kind: 'library.rebuild' }, save]).results.every(r => r.status === 'applied'), true);
  const preview = w.svc.preview({ kind: 'user.link', args: { target: 'codex', set: 'ui' } });
  assert.equal(preview.ok, true, JSON.stringify(preview.conflicts));
  assert.ok(!preview.lines.some(l => /whole library/.test(l.text)), said(preview));
  assert.deepEqual(preview.args, { target: 'codex', set: 'ui' });
  assert.equal(w.svc.apply([{ kind: 'user.link', args: preview.args }]).results[0].status, 'applied');
  const skills = path.join(w.homedir, '.codex', 'skills');
  assert.deepEqual(fs.readdirSync(skills).sort(), ['frontend-design', 'mine']);
  assert.ok(fs.existsSync(setView(w.svc.paths, 'ui')));
});

test('user.link: an unknown agent is refused', t => {
  const w = homeWithMine(t);
  const preview = w.svc.preview({ kind: 'user.link', args: { target: 'nope', set: null } });
  assert.equal(preview.ok, false);
  assert.match(preview.conflicts.join(' '), /Choose an agent/);
});

test('user.link: a home folder that points elsewhere is left as it is, and the text does not offer Repoint', t => {
  const f = fixture(t);
  const svc = new WriteService(f.options);
  assert.equal(svc.apply([{ kind: 'library.rebuild' }]).results[0].status, 'applied');
  const elsewhere = path.join(f.root, 'elsewhere-skills');
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.mkdirSync(path.join(f.homedir, '.codex'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(f.homedir, '.codex', 'skills'), 'junction');
  const preview = svc.preview({ kind: 'user.link', args: { target: 'codex', set: null } });
  assert.equal(preview.ok, false);
  const said = preview.conflicts.join(' ');
  assert.match(said, /left the home folder as it is/);
  assert.ok(!/Repoint/.test(said), said);
});
