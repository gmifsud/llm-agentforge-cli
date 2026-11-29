import { describe, expect, it } from 'vitest';
import { feedsFix, fixIntent, mapFix, wiringStatus } from './wiring-fix';
import type { Feeds, TargetReport } from './store';

const row = (feeds: Feeds, over: Partial<TargetReport> = {}) => ({ id: 'codex', feeds, copy: null, wiring: undefined, ...over }) as unknown as TargetReport;
const READ = { kind: 'vault-link', mark: '✓', summary: 'served', fix: null };

describe('feedsFix', () => {
  it('keeps the old buttons when doctor has not read the folder', () => {
    expect(feedsFix(row('vault'))).toBe('repoint');
    expect(feedsFix(row('broken'))).toBe('repoint');
    expect(feedsFix(row('needs-copy'))).toBe('copy');
    expect(feedsFix(row('copy', { copy: { state: 'stale', copiedAt: null } }))).toBe('refresh');
    expect(feedsFix(row('library'))).toBeNull();
  });

  it('offers none of them when doctor has read the folder and has no fix (a served vault link)', () => {
    expect(feedsFix(row('vault', { wiring: READ }))).toBeNull();
    expect(feedsFix(row('needs-copy', { wiring: READ }))).toBeNull();
    expect(feedsFix(row('copy', { copy: { state: 'stale', copiedAt: null }, wiring: READ }))).toBeNull();
  });
});

const BASE = ['link', '--path', '/p', '--target', 'codex'];

describe('fixIntent', () => {
  it('turns --force into a repoint', () => {
    expect(fixIntent([...BASE, '--force'], false)).toBe('repoint');
    expect(fixIntent([...BASE, '--force'], true)).toBe('repoint');
  });

  it('turns --link copy into a copy', () => {
    expect(fixIntent([...BASE, '--link', 'copy'], false)).toBe('copy');
  });

  it('turns a bare link into an adopt only when the folder is adoptable', () => {
    expect(fixIntent(BASE, true)).toBe('adopt');
    expect(fixIntent(BASE, false)).toBeNull();
  });

  it('offers nothing when there is no fix', () => {
    expect(fixIntent(null, true)).toBeNull();
    expect(fixIntent(null, false)).toBeNull();
  });

  it('never queues a change from an argv that replaces a folder', () => {
    expect(fixIntent([...BASE, '--force', '--no-preserve'], true)).toBeNull();
    expect(fixIntent([...BASE, '--link', 'copy', '--no-preserve'], false)).toBeNull();
    expect(fixIntent([...BASE, '--no-preserve'], true)).toBeNull();
  });

  it('treats only doctor\u0027s exact bare link as an adopt', () => {
    expect(fixIntent([...BASE, 'extra'], true)).toBeNull();
    expect(fixIntent(['link', '--path', '/p', '--target', 'codex', '--verbose'], true)).toBeNull();
    expect(fixIntent(['link', '--target', 'codex', '--path', '/p'], true)).toBeNull();
    expect(fixIntent(['link', '--path', '/p', '--target'], true)).toBeNull();
    expect(fixIntent(['link', '--path', '/p'], true)).toBeNull();
    expect(fixIntent(['sync', '--path', '/p', '--target', 'codex'], true)).toBeNull();
  });

  it('does not guess at a link kind it does not know', () => {
    expect(fixIntent([...BASE, '--link', 'junction'], true)).toBeNull();
  });
});

const doctor = (fix: string[] | null, over: Partial<TargetReport['wiring']> = {}) => ({ kind: 'x', mark: '!', summary: 's', fix, ...over });

describe('wiringStatus', () => {
  it('keeps doctor\u0027s summary, shows its mark, and names the set that the word link does not', () => {
    expect(wiringStatus(row('library', { wiring: doctor(null, { mark: '✓', summary: 'link' }) }))).toBe('✓ link');
    expect(wiringStatus(row('set', { set: 'ui', wiring: doctor(null, { mark: '✓', summary: 'link' }) }))).toBe('✓ link · reads the set ui');
  });

  it('falls back to the feeds wording when doctor has not read the folder', () => {
    expect(wiringStatus(row('vault'))).toBe('Reads your vault only');
    expect(wiringStatus(row('set', { set: 'ui' }))).toBe('Reads the set ui');
  });
});

describe('mapFix', () => {
  it('keeps the feeds buttons when doctor has not read the folder', () => {
    expect(mapFix(row('vault'))).toBe('repoint');
    expect(mapFix(row('needs-copy'))).toBe('copy');
    expect(mapFix(row('copy', { copy: { state: 'stale', copiedAt: null } }))).toBe('refresh');
  });

  it('offers no button when doctor has read the folder and has no fix', () => {
    expect(mapFix(row('vault', { wiring: doctor(null) }))).toBeNull();
    expect(mapFix(row('needs-copy', { wiring: doctor(null) }))).toBeNull();
    expect(mapFix(row('copy', { copy: { state: 'stale', copiedAt: null }, wiring: doctor(null) }))).toBeNull();
  });

  it('follows doctor\u0027s fix, and leaves Adopt to the project panel', () => {
    expect(mapFix(row('elsewhere', { wiring: doctor([...BASE, '--force']) }))).toBe('repoint');
    expect(mapFix(row('needs-copy', { wiring: doctor([...BASE, '--link', 'copy']) }))).toBe('copy');
    expect(mapFix(row('copy', { copy: { state: 'stale', copiedAt: null }, wiring: doctor([...BASE, '--link', 'copy']) }))).toBe('refresh');
    expect(mapFix(row('copy', { adoptable: { own: [], shared: [], incoming: 1, others: 0 }, wiring: doctor(BASE) }))).toBeNull();
  });
});