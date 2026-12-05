'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { materializeKept, KEPT_MARKER } = require('../src/deployment/kept');
const { tempRoot, makeVault } = require('./helpers');

const DEAD = 424242;
const RUNNING = 434343;
const isRunning = (pid) => pid === RUNNING;

/** A kept folder of one copy, built once, plus helpers to plant folders an earlier run left beside it. */
function setup(t) {
  const root = tempRoot(t);
  const vault = makeVault(root, 'vault', ['alpha']);
  const keptDir = path.join(root, '.agentforge', 'kept');
  const kept = [{ name: 'alpha-lab', originalPath: path.join(vault, 'alpha'), description: 'The lab copy.' }];
  materializeKept(keptDir, kept, { isRunning });
  const marked = (dir) => {
    fs.mkdirSync(path.join(dir, 'alpha-lab'), { recursive: true });
    fs.writeFileSync(path.join(dir, KEPT_MARKER), `${JSON.stringify({ folders: ['alpha-lab'] })}\n`);
    return dir;
  };
  const unmarked = (dir) => { fs.mkdirSync(path.join(dir, 'half-copied'), { recursive: true }); return dir; };
  const build = () => materializeKept(keptDir, kept, { isRunning });
  return { keptDir, marked, unmarked, build };
}

test('folders an earlier run left behind are removed when agentforge made them', (t) => {
  const f = setup(t);
  const old = f.marked(`${f.keptDir}.old-${DEAD}`);
  const staging = f.marked(`${f.keptDir}.staging-${DEAD}`);
  const result = f.build();
  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(staging), false);
  assert.deepEqual(result.built, ['alpha-lab']);
  assert.equal(result.stale, undefined, 'nothing left to report');
});

test('a previous folder this process left behind no longer blocks the next build', (t) => {
  const f = setup(t);
  const old = f.marked(`${f.keptDir}.old-${process.pid}`);
  const result = f.build();
  assert.equal(fs.existsSync(old), false);
  assert.deepEqual(result.built, ['alpha-lab']);
});

test('folders of a build that is still running are left alone and not reported', (t) => {
  const f = setup(t);
  const staging = f.marked(`${f.keptDir}.staging-${RUNNING}`);
  const result = f.build();
  assert.ok(fs.existsSync(staging), 'another process may be using it');
  assert.equal(result.stale, undefined);
});

test('a leftover agentforge cannot prove it made is kept and reported, and the build still succeeds', (t) => {
  const f = setup(t);
  const staging = f.unmarked(`${f.keptDir}.staging-${DEAD}`);
  const result = f.build();
  assert.ok(fs.existsSync(path.join(staging, 'half-copied')), 'nothing of unknown origin is removed');
  assert.deepEqual(result.stale, [staging]);
  assert.deepEqual(result.built, ['alpha-lab']);
});

test('a leftover that cannot be removed is reported, and the build still succeeds', (t) => {
  const f = setup(t);
  const old = f.marked(`${f.keptDir}.old-${DEAD}`);
  const rmSync = fs.rmSync;
  t.mock.method(fs, 'rmSync', (p, o) => { if (p === old) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }); return rmSync(p, o); });
  const result = f.build();
  t.mock.restoreAll();
  assert.deepEqual(result.stale, [old]);
  assert.deepEqual(result.built, ['alpha-lab']);
});

test('a previous folder of this process that agentforge did not make still stops the build', (t) => {
  const f = setup(t);
  const old = f.unmarked(`${f.keptDir}.old-${process.pid}`);
  assert.throws(() => f.build(), (e) => e.code === 'KEPT_BACKUP');
  assert.ok(fs.existsSync(path.join(old, 'half-copied')));
});
