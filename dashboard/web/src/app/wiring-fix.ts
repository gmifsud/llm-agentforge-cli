export type FixIntent = 'repoint' | 'copy' | 'adopt';

/**
 * Which queued change mends a folder, from the argv of the `link` command doctor offers (never run by the page).
 * `--force` repoints a link; `--link copy` swaps in a copy; a bare `link` merges the library into a plain folder, which is Adopt.
 * An argv that would replace a folder (`--no-preserve`) is never turned into a change.
 */
export function fixIntent(fix: string[] | null, adoptable: boolean): FixIntent | null {
  if (!fix || fix.includes('--no-preserve')) return null;
  if (fix.includes('--force')) return 'repoint';
  const at = fix.indexOf('--link');
  if (at >= 0) return fix[at + 1] === 'copy' ? 'copy' : null;
  return adoptable ? 'adopt' : null;
}
