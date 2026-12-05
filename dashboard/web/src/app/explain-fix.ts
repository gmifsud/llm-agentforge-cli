/** The one fix the page may act on: a library rebuild. Every other fix is only shown, for the person to run. */
export const REBUILD_FIX: readonly string[] = ['repo', 'sync', '--no-fetch'];

/** 'rebuild' only when the step's fix is exactly the no-fetch sync; null for any other fix and for none. */
export function explainAction(fix: string[] | null): 'rebuild' | null {
  return fix !== null && fix.length === REBUILD_FIX.length && fix.every((part, i) => part === REBUILD_FIX[i]) ? 'rebuild' : null;
}

/** A fix as it would be typed. */
export function fixCommand(fix: string[]): string { return ['agentforge', ...fix].join(' '); }
