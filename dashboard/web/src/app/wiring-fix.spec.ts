import { describe, expect, it } from 'vitest';
import { feedsFix, fixIntent } from './wiring-fix';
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

  it('does not guess at a link kind it does not know', () => {
    expect(fixIntent([...BASE, '--link', 'junction'], true)).toBeNull();
  });
});
