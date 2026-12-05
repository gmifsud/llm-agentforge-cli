'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ReadService } = require('../dashboard/server/read-service');
const { fixture } = require('./dashboard-fixtures');
const { mkLink } = require('./helpers');

function nodusSkill(root, name, manifest) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `Plain instructions for ${name}.\n`);   // no frontmatter
  fs.writeFileSync(path.join(dir, 'skill.json'), JSON.stringify(manifest));
}

test('the catalogue follows the Nodus adaptation the library uses', t => {
  const f = fixture(t);
  nodusSkill(f.source, 'prompt-only', { name: 'prompt-only', description: 'A prompt.', capabilities: [], tools: [] });
  nodusSkill(f.source, 'needs-app', { name: 'needs-app', description: 'Needs the app.', capabilities: ['nodus:legal'], tools: [] });
  const s = new ReadService(f.options);
  let catalog = s.refresh();
  const sourceId = catalog.sources.find(x => x.kind !== 'primary').id;
  const named = name => catalog.skills.find(x => x.name === name);
  const winnerNames = () => catalog.winnerIds.map(id => catalog.skills.find(x => x.id === id).name);

  assert.ok(winnerNames().includes('prompt-only'));
  assert.ok(!winnerNames().includes('needs-app'));
  assert.ok(named('needs-app'), 'a left-out skill was still found in its source');
  assert.deepEqual(named('prompt-only').adapted, { built: false });
  assert.deepEqual(catalog.notAdapted, [{ name: 'needs-app', sourceId, needs: ['nodus:legal'] }]);
  assert.ok(!('adapted' in named('browser-testing')));
  assert.ok(!fs.existsSync(path.join(f.homedir, '.agentforge', 'adapted')), 'refresh writes nothing');

  const built = path.join(f.homedir, '.agentforge', 'adapted', 'prompt-only');
  fs.mkdirSync(built, { recursive: true });
  fs.writeFileSync(path.join(built, 'SKILL.md'), '---\nname: prompt-only\ndescription: A prompt.\n---\nAdapted copy first line\n');
  catalog = s.refresh();
  assert.deepEqual(named('prompt-only').adapted, { built: true });
  assert.match(s.document(named('prompt-only').id, catalog.generation).text, /Adapted copy first line/);
});

test('a skill left out for needing the Nodus app is not the winner of a same-name clash', t => {
  const f = fixture(t);
  nodusSkill(f.source, 'needs-app', { name: 'needs-app', description: 'Needs the app.', capabilities: ['nodus:legal'], tools: [] });
  fs.mkdirSync(path.join(f.vault, 'needs-app'));
  fs.writeFileSync(path.join(f.vault, 'needs-app', 'SKILL.md'), '---\nname: needs-app\ndescription: the vault copy\n---\n# needs-app\n');
  // Source order puts the Nodus copy first, so without the adaptation it would win the clash.
  fs.writeFileSync(path.join(f.homedir, '.agentforge', 'config.json'), JSON.stringify({ vaultRoot: f.vault, sourcePriority: ['frontend-lab', 'vault'] }));
  const catalog = new ReadService(f.options).refresh();
  const sourceId = catalog.sources.find(x => x.kind !== 'primary').id;
  const nodus = catalog.skills.find(x => x.name === 'needs-app' && x.sourceId === sourceId);
  assert.ok(nodus, 'the Nodus copy was still found in its source');
  assert.ok(!catalog.winnerIds.includes(nodus.id));
  assert.ok(!catalog.collisions.some(c => c.winnerId === nodus.id), 'it is not a collision winner');
  assert.deepEqual(catalog.collisions.filter(c => c.name === 'needs-app'), [], 'the library holds no skill of that name, so there is nothing to decide');
  assert.deepEqual(catalog.notAdapted, [{ name: 'needs-app', sourceId, needs: ['nodus:legal'] }]);
});

test('a catalogue with no merge has no skills left out', t => {
  const f = fixture(t);
  fs.rmSync(f.source, { recursive: true, force: true });   // the attached source is now missing
  const catalog = new ReadService(f.options).refresh();
  assert.equal(catalog.mergeAvailable, false);
  assert.deepEqual(catalog.notAdapted, []);
});

function adaptedCopy(f, name, text) {
  const dir = path.join(f.homedir, '.agentforge', 'adapted', name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), text);
  return dir;
}

test('a built adapted copy is what the library diff expects, not the source folder', t => {
  const f = fixture(t);
  nodusSkill(f.source, 'prompt-only', { name: 'prompt-only', description: 'A prompt.', capabilities: [], tools: [] });
  const merged = path.join(f.homedir, '.agentforge', 'merged-skills', 'prompt-only');
  mkLink(path.join(f.source, 'prompt-only'), merged);
  const s = new ReadService(f.options);

  // The copy is not built, so the library rightly links the source folder.
  assert.ok(!s.refresh().library.change.includes('prompt-only'));

  const copy = adaptedCopy(f, 'prompt-only', '---\nname: prompt-only\ndescription: A prompt.\n---\nAdapted copy first line\n');
  // The copy exists but the on-disk link is still the source (no rebuild yet): the view now wants the copy, so the link is reported as needing a switch.
  assert.ok(s.refresh().library.change.includes('prompt-only'));

  // After the rebuild the link is the copy; the view's entry is the copy's folder, so nothing is listed as changed.
  fs.rmSync(merged, { recursive: true, force: true });
  mkLink(copy, merged);
  const library = s.refresh().library;
  assert.ok(!library.change.includes('prompt-only'));
  assert.ok(!fs.existsSync(path.join(copy, 'skill.json')), 'nothing was written into the copy');
});

test('an unbuilt adapted skill counts by its adapted category and description', t => {
  const f = fixture(t);
  nodusSkill(f.source, 'prompt-only', { name: 'prompt-only', description: 'A prompt that says things.', category: 'writing', capabilities: [], tools: [] });
  const s = new ReadService(f.options);
  let catalog = s.refresh();
  const named = () => catalog.skills.find(x => x.name === 'prompt-only');
  assert.equal(named().adapted.built, false);
  assert.equal(named().category, 'writing');
  assert.equal(named().descriptionChars, 'A prompt that says things.'.length);

  // Built, the copy has a description but no category line: the adapted category still counts.
  adaptedCopy(f, 'prompt-only', '---\nname: prompt-only\ndescription: A prompt that says things.\n---\nbody\n');
  catalog = s.refresh();
  assert.equal(named().adapted.built, true);
  assert.equal(named().category, 'writing');
  assert.equal(named().descriptionChars, 'A prompt that says things.'.length);
});

test('an unbuilt adapted skill has no missing-frontmatter finding, a built one is linted from its copy', t => {
  const f = fixture(t);
  nodusSkill(f.source, 'prompt-only', { name: 'prompt-only', description: 'A prompt.', capabilities: [], tools: [] });
  const s = new ReadService(f.options);
  const codes = catalog => catalog.health.findings.filter(x => x.skill === 'prompt-only').map(x => x.code);
  assert.deepEqual(codes(s.refresh()), []);

  // A copy with no frontmatter is a real problem, and is reported from the copy.
  const copy = adaptedCopy(f, 'prompt-only', 'No frontmatter here.\n');
  assert.deepEqual(codes(s.refresh()), ['NO_FRONTMATTER']);

  fs.writeFileSync(path.join(copy, 'SKILL.md'), '---\nname: prompt-only\ndescription: A prompt.\n---\nbody\n');
  assert.deepEqual(codes(s.refresh()), []);
});
