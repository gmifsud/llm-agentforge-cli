'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ReadService } = require('../dashboard/server/read-service');
const { allowedQuery } = require('../dashboard/server/constants');
const { preferList } = require('../dashboard/server/suggest-query');
const { fixture, contentSnapshot } = require('./dashboard-fixtures');

test('preferList splits on commas, trims, drops empties and strips a leading category:', () => {
  assert.deepEqual(preferList(['development,engineering', 'refactoring']), ['development', 'engineering', 'refactoring']);
  assert.deepEqual(preferList(['category:development', '']), ['development']);
  assert.deepEqual(preferList([' CATEGORY:Ops , ,Category:docs']), ['Ops', 'docs']);
  assert.deepEqual(preferList([]), []);
});

test('suggestSetFor with nothing preferred lists the groups and proposes nothing', t => {
  const s = new ReadService(fixture(t).options);
  const result = s.suggestSetFor({ name: 'core', preferred: [] });
  assert.equal(result.proposal, null);
  assert.ok(Array.isArray(result.groups));
  assert.equal(typeof result.budgetChars, 'number');
});

test('suggestSetFor reports a category that does not exist as unknown', t => {
  const s = new ReadService(fixture(t).options);
  const result = s.suggestSetFor({ name: 'core', preferred: ['no-such-category'] });
  assert.deepEqual(result.unknown, ['no-such-category']);
  assert.deepEqual(result.proposal.rules, []);
});

test('suggestSetFor proposes a set create command for a real category and writes nothing', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.vault, 'sql-review', 'SKILL.md'), '---\nname: sql-review\ndescription: Review SQL\ncategory: data\n---\n# sql-review\n');
  const s = new ReadService(f.options);
  const before = contentSnapshot(f.root);
  const result = s.suggestSetFor({ name: 'core', preferred: ['data'] });
  assert.deepEqual(result.unknown, []);
  assert.deepEqual(result.proposal.command, ['set', 'create', 'core', '--include', 'category:data']);
  assert.equal(result.proposal.fits, true);
  assert.deepEqual(contentSnapshot(f.root), before);
});

test('allowedQuery: set-suggest takes name and prefer only; the other rules stand', () => {
  assert.equal(allowedQuery('suggestSet', ['name', 'prefer']), true);
  assert.equal(allowedQuery('suggestSet', ['prefer']), true);
  assert.equal(allowedQuery('suggestSet', []), true);
  assert.equal(allowedQuery('suggestSet', ['name', 'budgetChars']), false);
  assert.equal(allowedQuery('suggestSet', ['generation']), false);
  assert.equal(allowedQuery('explain', ['target', 'skill']), true);
  assert.equal(allowedQuery('explain', ['name']), false);
  assert.equal(allowedQuery('document', ['generation']), true);
  assert.equal(allowedQuery('compare', ['generation']), true);
  assert.equal(allowedQuery('catalog', ['name']), false);
});

test('the set-suggest route answers a read, defaults the name to starter and rejects other keys', async t => {
  const { createDashboard } = require('../dashboard/server/http');
  const { API_HEADER, API_HEADER_VALUE } = require('../dashboard/server/constants');
  const f = fixture(t), assetRoot = path.join(f.root, 'ui');
  fs.mkdirSync(assetRoot); fs.writeFileSync(path.join(assetRoot, 'index.html'), '<h1>Fixture</h1>');
  fs.writeFileSync(path.join(f.vault, 'sql-review', 'SKILL.md'), '---\nname: sql-review\ndescription: Review SQL\ncategory: data\n---\n# sql-review\n');
  const app = await createDashboard({ options: f.options, assetRoot });
  t.after(() => app.close());
  const get = route => fetch(app.url + route, { headers: { [API_HEADER]: API_HEADER_VALUE } });
  const base = '/api/v1/set-suggest';
  const before = contentSnapshot(f.root);

  const plain = await get(base);
  assert.equal(plain.status, 200);
  assert.equal((await plain.json()).proposal, null);

  const named = await (await get(`${base}?prefer=category:DATA&prefer=nope,`)).json();
  assert.deepEqual(named.unknown, ['nope']);
  assert.deepEqual(named.proposal.command.slice(0, 3), ['set', 'create', 'starter']);

  const custom = await (await get(`${base}?name=core&prefer=data`)).json();
  assert.deepEqual(custom.proposal.command.slice(0, 3), ['set', 'create', 'core']);

  // A name that is present but empty is not the same as an absent one: it is not replaced with starter.
  const empty = await (await get(`${base}?name=&prefer=data`)).json();
  assert.deepEqual(empty.proposal.command.slice(0, 3), ['set', 'create', '']);

  assert.equal((await get(`${base}?budgetChars=10`)).status, 400);
  assert.equal((await get(`${base}?name=core&generation=x`)).status, 400);
  assert.deepEqual(contentSnapshot(f.root), before);
});
