import { describe, expect, it } from 'vitest';
import { applyProposal } from './suggest-set';

describe('applyProposal', () => {
  it('returns the proposed rules unchanged, including an exclude', () => {
    const rules = [{ type: 'category', value: 'development' }, { type: 'skill', value: 'orcaflex-spec-audit', exclude: true }] as const;
    const proposal = { rules: rules.map(r => ({ ...r })), cut: ['a'], skippedCategories: ['b'] };
    expect(applyProposal(proposal)).toEqual(rules);
    expect(applyProposal(proposal)?.[1].exclude).toBe(true);
  });

  it('returns null for no proposal, so the editor keeps its rules', () => {
    expect(applyProposal(null)).toBeNull();
  });
});
