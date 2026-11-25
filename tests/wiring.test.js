'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { WIRING, MARK, classifyWiring, fixCommand } = require('../src/domain/wiring');

const link = (reads, extra = {}) => ({ folder: 'link', broken: false, reads, ...extra });
const directory = (extra = {}) => ({ folder: 'directory', copy: null, shared: 0, ...extra });

test('classifyWiring: every state of an agent folder gets one kind and one mark', () => {
  const rows = [
    [{ folder: 'missing' }, WIRING.ABSENT, MARK.ABSENT],
    [{ folder: 'file' }, WIRING.FILE, MARK.BROKEN],
    [link('library', { broken: true }), WIRING.BROKEN_LINK, MARK.BROKEN],
    [link('library'), WIRING.LIBRARY_LINK, MARK.SERVED],
    [link('set'), WIRING.SET_LINK, MARK.SERVED],
    [link('other'), WIRING.OTHER_LINK, MARK.NOTICE],
    [directory({ shared: 0 }), WIRING.UNRELATED, MARK.NOTICE],
    [directory({ shared: 12 }), WIRING.PARTIAL, MARK.NOTICE],
  ];
  for (const [observation, kind, mark] of rows) assert.deepEqual(classifyWiring(observation), { kind, mark }, JSON.stringify(observation));
});

test('classifyWiring: a link to the vault is fine alone and not fine once sources are registered', () => {
  assert.deepEqual(classifyWiring(link('vault', { registered: false })), { kind: WIRING.VAULT_LINK, mark: MARK.SERVED });
  assert.deepEqual(classifyWiring(link('vault', { registered: true })), { kind: WIRING.VAULT_LINK, mark: MARK.NOTICE });
});

test('classifyWiring: a link a tool cannot follow is not served, however healthy the link is', () => {
  assert.deepEqual(classifyWiring(link('library', { needsCopy: true })), { kind: WIRING.LIBRARY_LINK, mark: MARK.NOTICE });
});

test('classifyWiring: a copy is served for a tool that needs one, approximate for the rest, and not fine once stale', () => {
  const fresh = { managed: true, state: 'fresh' }, stale = { managed: true, state: 'stale' };
  assert.deepEqual(classifyWiring(directory({ copy: fresh, copyOnly: true })), { kind: WIRING.COPY, mark: MARK.SERVED });
  assert.deepEqual(classifyWiring(directory({ copy: fresh })), { kind: WIRING.COPY, mark: MARK.COPY });
  assert.deepEqual(classifyWiring(directory({ copy: stale })), { kind: WIRING.COPY, mark: MARK.NOTICE });
  assert.deepEqual(classifyWiring(directory({ copy: stale, copyOnly: true })), { kind: WIRING.COPY, mark: MARK.NOTICE });
});

test('fixCommand: names the existing link command for each state, as data', () => {
  const at = { projectRoot: 'D:\\Repos\\app', targetId: 'codex' };
  const base = ['link', '--path', 'D:\\Repos\\app', '--target', 'codex'];
  const fix = (observation, extra = {}) => fixCommand({ ...at, ...classifyWiring(observation), ...extra });

  assert.deepEqual(fix(directory({ shared: 0 })), base, 'an unrelated folder is merged into, never replaced');
  assert.deepEqual(fix(directory({ shared: 5 })), base);
  assert.equal(fix({ folder: 'missing' }), null, 'a tool that is not used is not a defect');
  assert.deepEqual(fix(link('vault', { registered: true })), [...base, '--force'], 'repointing a link needs --force; the vault is untouched');
  assert.deepEqual(fix(link('other')), [...base, '--force']);
  assert.deepEqual(fix(link('library', { broken: true })), [...base, '--force']);
  assert.deepEqual(fix(directory({ copy: { managed: true, state: 'stale' } })), [...base, '--link', 'copy'], 'a stale copy is refreshed');
  assert.deepEqual(fix(link('library', { needsCopy: true })), [...base, '--link', 'copy'], 'the same source as a copy needs no --force (plan.js)');
  assert.equal(fix(link('set', { needsCopy: true })), null, 'the set is not named here, so no command is guessed');
});

test('fixCommand: nothing to fix gives nothing, a file is never fixed for you, and replacing is never offered', () => {
  const at = { projectRoot: 'p', targetId: 'claude' };
  for (const observation of [link('library'), link('set'), link('vault', { registered: false }), directory({ copy: { managed: true, state: 'fresh' }, copyOnly: true })]) {
    assert.equal(fixCommand({ ...at, ...classifyWiring(observation) }), null, JSON.stringify(observation));
  }
  assert.equal(fixCommand({ ...at, ...classifyWiring({ folder: 'file' }) }), null);
  assert.equal(fixCommand({ ...at, ...classifyWiring({ folder: 'missing' }) }), null, 'an unused tool has nothing to fix');
  const every = [directory(), directory({ shared: 3 }), link('vault', { registered: true }), link('other'), directory({ copy: { managed: true, state: 'stale' } })];
  for (const observation of every) {
    const argv = fixCommand({ ...at, ...classifyWiring(observation) });
    assert.ok(!argv.includes('--no-preserve'), 'the destructive flag is never printed');
    assert.ok(!(argv.includes('--force') && argv.includes('--no-preserve')));
  }
});
