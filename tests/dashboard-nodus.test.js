'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ReadService } = require('../dashboard/server/read-service');
const { fixture } = require('./dashboard-fixtures');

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
