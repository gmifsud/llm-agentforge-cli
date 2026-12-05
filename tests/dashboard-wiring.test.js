'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ReadService } = require('../dashboard/server/read-service');
const { WIRING } = require('../src/domain/wiring');
const { fixture } = require('./dashboard-fixtures');

test('each project target carries its doctor wiring, and the gap is a count only', t => {
  const f = fixture(t), s = new ReadService(f.options);
  const catalog = s.refresh();
  const targets = catalog.projects[0].targets;
  const claude = targets.find(x => x.id === 'claude'), codex = targets.find(x => x.id === 'codex');
  assert.equal(claude.wiring.kind, WIRING.VAULT_LINK);
  assert.equal(claude.wiring.mark, '!');
  assert.equal(typeof claude.wiring.summary, 'string');
  assert.deepEqual(claude.wiring.fix, ['link', '--path', f.project, '--target', 'claude', '--force']);
  assert.equal(codex.wiring.kind, WIRING.OTHER_LINK);
  assert.deepEqual(codex.wiring.fix, ['link', '--path', f.project, '--target', 'codex', '--force']);
  assert.equal(codex.wiring.fix.at(-1), '--force');
  assert.ok(!JSON.stringify(catalog).includes('--no-preserve'));
  assert.ok(catalog.vaultGap === null || (typeof catalog.vaultGap.skills === 'number' && typeof catalog.vaultGap.sources === 'number' && !('names' in catalog.vaultGap)));
});

test('the gap counts library skills the vault lacks and the sources they come from', t => {
  const f = fixture(t), s = new ReadService(f.options);
  // The fixture's source adds browser-testing; frontend-design is also in the vault.
  assert.deepEqual(s.refresh().vaultGap, { skills: 1, sources: 1 });
});

test('a project with no link to the vault leaves the gap null and project() agrees on registration', t => {
  const f = fixture(t);
  fs.rmSync(path.join(f.project, '.claude', 'skills'), { recursive: true, force: true });   // removes the link, not the vault
  const s = new ReadService(f.options);
  const catalog = s.refresh();
  assert.equal(catalog.vaultGap, null);
  const alone = s.project(s.context().projects[0].id);
  assert.deepEqual(alone.targets.map(x => x.wiring), catalog.projects[0].targets.map(x => x.wiring));
});

function countingGit(f) {
  const git = { calls: 0, worktrees() {
    git.calls++;
    return [{ path: f.project, branch: 'main', main: true, prunable: false }, { path: path.join(f.root, 'gone'), branch: 'old', main: false, prunable: true }];
  } };
  return git;
}

test('worktrees are read when asked for, never by the catalogue refresh', t => {
  const f = fixture(t), git = countingGit(f), s = new ReadService({ ...f.options, git });
  s.refresh();
  assert.equal(git.calls, 0);
  const report = s.worktrees(s.context().projects[0].id);
  assert.equal(git.calls, 1);
  assert.equal(report.total, 2);
  assert.equal(report.rows[0].current, true);
  assert.equal(report.rows[1].gone, true);
  assert.deepEqual(report.rows[1].targets, {});
  assert.equal(report.rows[0].targets.claude.kind, WIRING.VAULT_LINK);
  assert.equal(report.folders.claude, 1);
});

test('worktrees of an unknown project fail as project() does', t => {
  const f = fixture(t), s = new ReadService({ ...f.options, git: countingGit(f) });
  const missing = 'f'.repeat(64);
  let expected;
  try { s.project(missing); } catch (e) { expected = e; }
  assert.throws(() => s.worktrees(missing), e => e.code === expected.code && e.status === expected.status && e.message === expected.message);
});

test('the worktrees route takes no query string', async t => {
  const { createDashboard } = require('../dashboard/server/http');
  const { API_HEADER, API_HEADER_VALUE } = require('../dashboard/server/constants');
  const f = fixture(t), assetRoot = path.join(f.root, 'ui');
  fs.mkdirSync(assetRoot); fs.writeFileSync(path.join(assetRoot, 'index.html'), '<h1>Fixture</h1>');
  const app = await createDashboard({ options: f.options, assetRoot });
  t.after(() => app.close());
  const id = new ReadService(f.options).context().projects[0].id;
  const get = route => fetch(app.url + route, { headers: { [API_HEADER]: API_HEADER_VALUE } });
  assert.equal((await get(`/api/v1/projects/${id}/worktrees`)).status, 200);
  assert.equal((await get(`/api/v1/projects/${id}/worktrees?generation=x`)).status, 400);
});
