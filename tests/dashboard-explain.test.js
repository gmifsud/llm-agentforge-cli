'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ReadService } = require('../dashboard/server/read-service');
const { allowedQuery, ReadError } = require('../dashboard/server/constants');
const { fixture, contentSnapshot } = require('./dashboard-fixtures');

const ORDER = ['source', 'merge', 'set', 'delivery', 'rules', 'shadow', 'listing'];

test('explain reports where browser-testing is lost for an agent linked to the vault only', t => {
  const f = fixture(t), s = new ReadService(f.options);
  const id = s.context().projects[0].id;
  const result = s.explain(id, 'claude', 'browser-testing');
  assert.equal(result.reaches, false);
  assert.equal(result.lostAt, 'delivery');
  assert.equal(result.steps.length, 7);
  assert.deepEqual(result.steps.map(x => x.id), ORDER);
  assert.equal(result.target, 'claude');
  assert.equal(result.skill, 'browser-testing');
  assert.ok(result.steps.every(x => x.fix === null || Array.isArray(x.fix)));
});

test('explain wants one agent and a skill, and says so as a 400', t => {
  const f = fixture(t), s = new ReadService(f.options);
  const id = s.context().projects[0].id;
  assert.throws(() => s.explain(id, 'all', 'browser-testing'), e => e instanceof ReadError && e.status === 400 && /one agent/.test(e.message));
  for (const [target, skill] of [['claude', ''], ['', 'browser-testing'], [null, 'browser-testing'], ['claude', undefined], ['claude', 7]]) {
    assert.throws(() => s.explain(id, target, skill), e => e instanceof ReadError && e.status === 400, `${target}/${skill}`);
  }
});

test('explain of an unknown project fails as project() does', t => {
  const f = fixture(t), s = new ReadService(f.options);
  const missing = 'f'.repeat(64);
  let expected;
  try { s.project(missing); } catch (e) { expected = e; }
  assert.throws(() => s.explain(missing, 'claude', 'browser-testing'), e => e.code === expected.code && e.status === expected.status && e.message === expected.message);
});

test('explain writes nothing', t => {
  const f = fixture(t), s = new ReadService(f.options);
  const id = s.context().projects[0].id;
  const before = contentSnapshot(f.root);
  s.explain(id, 'claude', 'browser-testing');
  assert.deepEqual(contentSnapshot(f.root), before);
});

test('allowedQuery: explain takes target and skill, document and compare take generation, the rest take nothing', () => {
  assert.equal(allowedQuery('explain', ['target', 'skill']), true);
  assert.equal(allowedQuery('explain', ['target']), true);
  assert.equal(allowedQuery('explain', ['target', 'skill', 'vault']), false);
  assert.equal(allowedQuery('explain', ['generation']), false);
  assert.equal(allowedQuery('document', ['generation']), true);
  assert.equal(allowedQuery('compare', ['generation']), true);
  assert.equal(allowedQuery('document', ['target']), false);
  for (const op of ['project', 'worktrees', 'context', 'catalog']) {
    assert.equal(allowedQuery(op, []), true, op);
    assert.equal(allowedQuery(op, ['generation']), false, op);
  }
});

test('the explain route answers a read, requires both keys, and rejects any other', async t => {
  const { createDashboard } = require('../dashboard/server/http');
  const { API_HEADER, API_HEADER_VALUE } = require('../dashboard/server/constants');
  const f = fixture(t), assetRoot = path.join(f.root, 'ui');
  fs.mkdirSync(assetRoot); fs.writeFileSync(path.join(assetRoot, 'index.html'), '<h1>Fixture</h1>');
  const app = await createDashboard({ options: f.options, assetRoot });
  t.after(() => app.close());
  const id = new ReadService(f.options).context().projects[0].id;
  const get = route => fetch(app.url + route, { headers: { [API_HEADER]: API_HEADER_VALUE } });
  const base = `/api/v1/projects/${id}/explain`;
  const ok = await get(`${base}?target=claude&skill=browser-testing`);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.lostAt, 'delivery');
  assert.equal(body.steps.length, 7);
  assert.equal((await get(`${base}?target=claude`)).status, 400);
  assert.equal((await get(`${base}?skill=browser-testing`)).status, 400);
  assert.equal((await get(base)).status, 400);
  assert.equal((await get(`${base}?target=claude&skill=browser-testing&vault=x`)).status, 400);
  assert.equal((await get(`${base}?target=claude&skill=browser-testing&generation=x`)).status, 400);
  const many = await get(`${base}?target=all&skill=browser-testing`);
  assert.equal(many.status, 400);
  assert.match((await many.json()).error.message, /one agent/);
  assert.equal((await get(`/api/v1/projects/${id}?generation=x`)).status, 400);
  assert.equal((await get(`/api/v1/projects/${'f'.repeat(64)}/explain?target=claude&skill=x`)).status, 404);
});
