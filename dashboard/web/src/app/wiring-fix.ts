import { agentState, needsCopy, needsRepoint, staleCopy } from './agent-status';
import type { TargetReport } from './store';

export type FixIntent = 'repoint' | 'copy' | 'adopt';

/**
 * The status line of one agent, shared by the project panel and the wiring map.
 * With doctor's reading it is the mark and summary doctor gives, plus the set's name when the agent reads a set
 * (the summary is the word "link" for a set and for the whole library alike). Without a reading it is the older `feeds` wording.
 */
export function wiringStatus(t: TargetReport): string {
  if (!t.wiring) return agentState(t).text;
  const line = `${t.wiring.mark} ${t.wiring.summary}`;
  return t.set ? `${line} · reads the set ${t.set}` : line;
}

/**
 * The Repoint, Copy instead or Refresh copy button drawn from `feeds`, for a target with no doctor reading.
 * When doctor has read the folder, its fix is the only source of those buttons: a null fix means none is offered.
 */
export function feedsFix(t: TargetReport): 'repoint' | 'copy' | 'refresh' | null {
  if (t.wiring) return null;
  if (needsRepoint(t)) return 'repoint';
  if (needsCopy(t)) return 'copy';
  if (staleCopy(t)) return 'refresh';
  return null;
}

/**
 * Which of the map's three fix buttons a target gets. Doctor's fix decides when doctor has read the folder
 * (a null fix, or an Adopt that only the project panel offers, means none); otherwise `feeds` does, as before.
 */
export function mapFix(t: TargetReport): 'repoint' | 'copy' | 'refresh' | null {
  if (!t.wiring) return feedsFix(t);
  const intent = fixIntent(t.wiring.fix, !!t.adoptable);
  return intent === 'repoint' ? 'repoint' : intent === 'copy' ? (staleCopy(t) ? 'refresh' : 'copy') : null;
}

/** Doctor's bare fix for a plain folder: `link --path <path> --target <id>`, and nothing else. */
function isBareLink(fix: string[]) {
  return fix.length === 5 && fix[0] === 'link' && fix[1] === '--path' && fix[3] === '--target'
    && !!fix[2] && !fix[2].startsWith('--') && !!fix[4] && !fix[4].startsWith('--');
}

/**
 * Which queued change mends a folder, from the argv of the `link` command doctor offers (never run by the page).
 * `--force` repoints a link; `--link copy` swaps in a copy; exactly doctor's bare `link` merges the library into a plain folder, which is Adopt.
 * An argv that would replace a folder (`--no-preserve`) is never turned into a change, and neither is any other shape.
 */
export function fixIntent(fix: string[] | null, adoptable: boolean): FixIntent | null {
  if (!fix || fix.includes('--no-preserve')) return null;
  if (fix.includes('--force')) return 'repoint';
  const at = fix.indexOf('--link');
  if (at >= 0) return fix[at + 1] === 'copy' ? 'copy' : null;
  return adoptable && isBareLink(fix) ? 'adopt' : null;
}
