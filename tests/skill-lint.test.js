'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseFrontmatter, rewriteFrontmatter, lintSkill, findShadows } = require('../src/discovery/skill-lint');
const { estimateListing, describeListing } = require('../src/discovery/listing-budget');
const { tempRoot } = require('./helpers');

function skill(root, folder, text) {
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), text);
  return dir;
}
const codes = (dir) => lintSkill(dir).findings.map((f) => f.code).sort();

test('frontmatter: plain, quoted and block values; must open on line 1', () => {
  const fm = parseFrontmatter('---\nname: tdd\ndescription: "Red, green: refactor"\nuser-invocable: false\nlong: >\n  folded\n  text\nlit: |\n  a\n  b\n---\n# body\n');
  assert.deepEqual(fm.fields, { name: 'tdd', description: 'Red, green: refactor', 'user-invocable': 'false', long: 'folded text', lit: 'a\nb' });
  assert.equal(fm.body.trim(), '# body');
  assert.equal(parseFrontmatter('\n---\nname: x\n---\n').fields, null, 'a blank first line means no frontmatter');
  assert.equal(parseFrontmatter('# just a heading\n').fields, null);
  assert.equal(parseFrontmatter('---\r\nname: x\r\n---\r\nbody').fields.name, 'x', 'CRLF files parse');
});

test('a well-formed skill has no findings', (t) => {
  const root = tempRoot(t);
  assert.deepEqual(codes(skill(root, 'tdd', '---\nname: tdd\ndescription: Test first.\n---\nbody')), []);
});

test('each problem is reported with the tools it breaks in', (t) => {
  const root = tempRoot(t);
  assert.deepEqual(codes(skill(root, 'a', '# no frontmatter\n')), ['NO_FRONTMATTER']);
  assert.deepEqual(codes(skill(root, 'b', '---\ndescription: d\n---\n')), ['NAME_MISSING']);
  assert.deepEqual(codes(skill(root, 'c', '---\nname: c\n---\n')), ['DESCRIPTION_MISSING']);
  assert.deepEqual(codes(skill(root, 'folder-x', '---\nname: other\ndescription: d\n---\n')), ['NAME_MISMATCH']);
  assert.deepEqual(codes(skill(root, 'Bad_Name', '---\nname: Bad_Name\ndescription: d\n---\n')), ['NAME_CHARSET']);
  assert.deepEqual(codes(skill(root, 'long', `---\nname: long\ndescription: ${'x'.repeat(1600)}\n---\n`)), ['DESCRIPTION_LONG']);
  assert.deepEqual(codes(skill(root, 'hidden', '---\nname: hidden\ndescription: d\nuser-invocable: false\n---\n')), ['NOT_USER_INVOCABLE']);
  assert.deepEqual(codes(skill(root, 'manual', '---\nname: manual\ndescription: d\ndisable-model-invocation: true\n---\n')), ['MODEL_INVOCATION_OFF']);

  const mismatch = lintSkill(path.join(root, 'folder-x')).findings[0];
  assert.equal(mismatch.severity, 'error');
  assert.ok(mismatch.tools.includes('cursor'), 'Cursor requires name to equal the folder');
  assert.ok(!mismatch.tools.includes('claude'), 'Claude Code does not');
  assert.match(mismatch.message, /other.*folder-x/);
  const missing = lintSkill(path.join(root, 'nope'));
  assert.deepEqual(missing.findings.map((f) => f.code), ['NO_SKILL_MD']);
});

test('shadowing: a same-name skill at the personal level hides the linked one', (t) => {
  const root = tempRoot(t);
  const personal = path.join(root, 'home', '.claude', 'skills');
  skill(personal, 'tdd', '---\nname: tdd\ndescription: mine\n---\n');
  fs.mkdirSync(path.join(personal, '.trash'), { recursive: true });
  fs.mkdirSync(path.join(personal, 'not-a-skill'), { recursive: true });
  const shadows = findShadows(['tdd', 'diagnose', 'TDD-other'], [{ tool: 'claude', level: 'personal', dir: personal }, { tool: 'gemini', level: 'personal', dir: path.join(root, 'missing') }]);
  assert.deepEqual(shadows, [{ name: 'tdd', tool: 'claude', level: 'personal', path: path.join(personal, 'tdd') }]);
});

test('listing budget: names always fit; counts how many descriptions cannot', () => {
  const skills = Array.from({ length: 10 }, (_, i) => ({ name: `s${i}`, description: 'd'.repeat(100) }));
  const fits = estimateListing(skills, { budgetChars: 2000 });
  assert.deepEqual({ total: fits.descriptionChars, dropped: fits.dropped, fits: fits.fits }, { total: 1000, dropped: 0, fits: true });
  const tight = estimateListing(skills, { budgetChars: 350 });
  assert.equal(tight.fits, false);
  assert.equal(tight.dropped, 7, 'three 100-character descriptions fit in 350');
  assert.equal(tight.entries, 10);
  // Best case is assumed (shortest first), so "dropped" is a floor, never an overstatement.
  const mixed = estimateListing([{ name: 'a', description: 'x'.repeat(300) }, { name: 'b', description: 'y'.repeat(10) }, { name: 'c', description: '' }], { budgetChars: 50 });
  assert.equal(mixed.dropped, 1);
  assert.equal(mixed.withoutDescription, 1);
  // Per-entry cap: an over-long description only counts up to the cap.
  assert.equal(estimateListing([{ name: 'a', description: 'x'.repeat(5000) }], { budgetChars: 99999, perEntryCap: 1536 }).descriptionChars, 1536);
  // Budget from a context window: 1% of tokens, about four characters per token.
  assert.equal(estimateListing([], { contextTokens: 200000 }).budgetChars, 8000);
  assert.equal(estimateListing([], { contextTokens: 1000000 }).budgetChars, 40000);
});

test('describeListing: one skill is shown, at risk or without a description, by the same shortest-first rule as the estimate', () => {
  const skills = [{ name: 'long', description: 'x'.repeat(300) }, { name: 'short', description: 'y'.repeat(10) }, { name: 'mid', description: 'z'.repeat(40) }, { name: 'none', description: '' }];
  const at = (name, budgetChars) => describeListing(skills, name, { budgetChars });
  assert.equal(at('short', 60).status, 'shown');
  assert.equal(at('mid', 60).status, 'shown', '10 + 40 fit in 60');
  assert.equal(at('long', 60).status, 'at-risk');
  assert.equal(at('none', 60).status, 'no-description');
  assert.equal(describeListing(skills, 'absent', { budgetChars: 60 }), null);
  // It agrees with the estimate on how many are shown.
  const shown = ['long', 'short', 'mid'].filter((n) => at(n, 60).status === 'shown').length;
  assert.equal(shown, estimateListing(skills, { budgetChars: 60 }).kept);
  // Equal lengths are ordered by name, so the answer is the same whichever way the list is given.
  const twins = [{ name: 'b', description: 'x'.repeat(30) }, { name: 'a', description: 'x'.repeat(30) }];
  assert.deepEqual([describeListing(twins, 'a', { budgetChars: 30 }).status, describeListing(twins, 'b', { budgetChars: 30 }).status], ['shown', 'at-risk']);
});

test('rewriteFrontmatter changes only name and description and keeps CRLF and BOM', () => {
  const src = '﻿---\r\nname: brainstorming\r\ndescription: old\r\nlicense: MIT\r\n---\r\n# Body\r\n';
  const out = rewriteFrontmatter(src, { name: 'brainstorming-gate', description: 'new one' });
  assert.equal(out, '﻿---\r\nname: brainstorming-gate\r\ndescription: >-\r\n  new one\r\nlicense: MIT\r\n---\r\n# Body\r\n');
});

test('rewriteFrontmatter replaces a block-scalar description whole', () => {
  const src = '---\nname: a\ndescription: |\n  line one\n  line two\nk: v\n---\nbody\n';
  assert.equal(rewriteFrontmatter(src, { name: 'a-b', description: 'x' }), '---\nname: a-b\ndescription: >-\n  x\nk: v\n---\nbody\n');
});

test('rewriteFrontmatter round-trips awkward descriptions through parseFrontmatter', () => {
  const d = 'Use when "quoted" \\ back: slash # hash --- dashes';
  assert.equal(parseFrontmatter(rewriteFrontmatter('---\nname: a\n---\n', { name: 'a-b', description: d })).fields.description, d);
});

test('rewriteFrontmatter inserts missing lines and a missing block', () => {
  assert.equal(rewriteFrontmatter('# Only body\n', { name: 'a-b', description: 'd' }), '---\nname: a-b\ndescription: >-\n  d\n---\n# Only body\n');
  assert.equal(rewriteFrontmatter('---\nlicense: MIT\n---\nb\n', { name: 'a-b', description: 'd' }), '---\nlicense: MIT\nname: a-b\ndescription: >-\n  d\n---\nb\n');
});

test('rewriteFrontmatter refuses a description with a line break', () => {
  assert.throws(() => rewriteFrontmatter('---\nname: a\n---\n', { name: 'a-b', description: 'x\ny' }), { code: 'KEPT_DESCRIPTION' });
});

test('rewriteFrontmatter preserves each untouched line terminator in mixed endings', () => {
  const src = '---\nname: a\r\ndescription: old\nlicense: MIT\r\n---\r\nbody\nmore\r\n';
  assert.equal(rewriteFrontmatter(src, { name: 'a-b', description: 'd' }), '---\nname: a-b\r\ndescription: >-\n  d\nlicense: MIT\r\n---\r\nbody\nmore\r\n');
});

test('rewriteFrontmatter keeps blank lines that followed a replaced description', () => {
  assert.equal(
    rewriteFrontmatter('---\nname: a\ndescription: old\n\nlicense: MIT\n---\nb\n', { name: 'a', description: 'd' }),
    '---\nname: a\ndescription: >-\n  d\n\nlicense: MIT\n---\nb\n',
  );
});
test('rewriteFrontmatter uses CRLF for inserted lines when any CRLF is present, even after an LF first line', () => {
  const src = '---\nname: a\r\nlicense: MIT\n---\r\nbody\r\n';
  assert.equal(rewriteFrontmatter(src, { name: 'a', description: 'd' }), '---\nname: a\r\nlicense: MIT\ndescription: >-\r\n  d\r\n---\r\nbody\r\n');
});
