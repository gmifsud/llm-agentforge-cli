import { describe, expect, it } from 'vitest';
import { explainAction } from './explain-fix';

describe('explainAction', () => {
  it('offers the library rebuild only for the exact no-fetch sync', () => {
    expect(explainAction(['repo', 'sync', '--no-fetch'])).toBe('rebuild');
  });

  it('offers nothing for any other command, so it is only shown', () => {
    expect(explainAction(['link', '--path', 'P', '--target', 'claude', '--force'])).toBeNull();
    expect(explainAction(['repo', 'sync'])).toBeNull();
    expect(explainAction(['repo', 'sync', '--no-fetch', '--force'])).toBeNull();
    expect(explainAction(['repo', 'sync', '--fetch'])).toBeNull();
    expect(explainAction([])).toBeNull();
  });

  it('offers nothing when there is no fix', () => {
    expect(explainAction(null)).toBeNull();
  });
});
