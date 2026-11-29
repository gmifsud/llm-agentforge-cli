import { describe, expect, it } from 'vitest';
import { fixIntent } from './wiring-fix';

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
