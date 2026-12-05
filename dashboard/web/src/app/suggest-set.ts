import type { SetRule } from './store';

/** The part of a set suggestion that fills the editor. */
export interface Proposal { rules: SetRule[]; cut: string[]; skippedCategories: string[] }

/**
 * The rules to put in the editor for a suggestion, exactly as proposed (an exclude stays an exclude), or null when
 * there is no proposal, meaning the editor keeps the rules it has. This only chooses; it never saves.
 */
export function applyProposal(proposal: Proposal | null): SetRule[] | null {
  return proposal ? proposal.rules : null;
}
