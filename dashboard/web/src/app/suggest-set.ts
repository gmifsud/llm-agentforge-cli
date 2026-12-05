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

/** What the editor hands the queue: how to read, which list is showing now, and what to do with each outcome. */
export interface SuggestQueueHooks<R> {
  read: (prefer: string[]) => Promise<R>;
  current: () => string[];
  onBusy: (busy: boolean) => void;
  onResult: (result: R) => void;
  onError: () => void;
}

export interface SuggestQueue { request(): void; reset(): void }

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Runs suggestion reads one at a time. The server answers a second concurrent read with 503 BUSY, so a request that
 * arrives while one is in flight only marks that the list may have changed. When the read finishes, a result is applied
 * only if it was asked for the list showing now; otherwise exactly one follow-up goes out for the list showing now, and
 * the stale result (or its failure) is dropped. reset() forgets the read in flight, for when the set being edited changes.
 */
export function createSuggestQueue<R>(hooks: SuggestQueueHooks<R>): SuggestQueue {
  let running = false, pending = false, generation = 0;

  async function run() {
    running = true;
    let last = generation;
    try {
      for (;;) {
        const gen = generation, sent = hooks.current();
        last = gen;
        pending = false;
        hooks.onBusy(true);
        let outcome: { ok: true; value: R } | { ok: false };
        try { outcome = { ok: true, value: await hooks.read(sent) }; } catch { outcome = { ok: false }; }
        if (gen === generation && sameList(sent, hooks.current())) {
          if (outcome.ok) hooks.onResult(outcome.value); else hooks.onError();
          return;
        }
        if (gen !== generation && !pending) return;
      }
    } finally {
      running = false;
      if (last === generation) hooks.onBusy(false);
    }
  }

  return {
    request() { if (running) pending = true; else void run(); },
    reset() { generation++; pending = false; hooks.onBusy(false); },
  };
}
