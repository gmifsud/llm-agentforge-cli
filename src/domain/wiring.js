'use strict';
/**
 * What an agent's skills folder in a project actually is, and what to do about it. Pure rules: the facts come from
 * src/application/wiring.js, so this file can be tested with a table.
 *
 * Only a link to the library or to a set is a tick. A link to the vault is a tick only while no source is registered,
 * because with sources the library holds skills the vault does not. A copy follows the library only when `link` is run
 * again, so it is approximate (`~`), except for a tool that cannot follow links and needs one.
 */

const WIRING = Object.freeze({
  ABSENT: 'absent',
  FILE: 'file',
  BROKEN_LINK: 'broken-link',
  LIBRARY_LINK: 'library-link',
  SET_LINK: 'set-link',
  VAULT_LINK: 'vault-link',
  OTHER_LINK: 'other-link',
  COPY: 'copy',
  UNRELATED: 'unrelated-directory',
  PARTIAL: 'partial-directory',
});

const MARK = Object.freeze({ SERVED: '✓', COPY: '~', NOTICE: '!', BROKEN: '✗', ABSENT: '·' });

const COPY_STATE = Object.freeze({ FRESH: 'fresh', STALE: 'stale' });

/**
 * One kind and one mark for a folder.
 *   folder      'missing' | 'link' | 'directory' | 'file'
 *   broken      a link whose target is gone
 *   reads       what a link points at: 'library' | 'set' | 'vault' | 'other'
 *   needsCopy   a link in a tool that ignores links
 *   copy        { managed, state } for a directory agentforge copied, else null
 *   copyOnly    the tool needs a real copy
 *   shared      entries of an unmanaged directory that share a name with a library skill
 *   registered  at least one source is registered
 */
function classifyWiring({ folder, broken = false, reads = 'other', needsCopy = false, copy = null, copyOnly = false, shared = 0, registered = false }) {
  if (folder === 'missing') return { kind: WIRING.ABSENT, mark: MARK.ABSENT };
  if (folder === 'file') return { kind: WIRING.FILE, mark: MARK.BROKEN };
  if (folder === 'link') {
    if (broken) return { kind: WIRING.BROKEN_LINK, mark: MARK.BROKEN };
    const served = needsCopy ? MARK.NOTICE : MARK.SERVED;
    if (reads === 'library') return { kind: WIRING.LIBRARY_LINK, mark: served };
    if (reads === 'set') return { kind: WIRING.SET_LINK, mark: served };
    if (reads === 'vault') return { kind: WIRING.VAULT_LINK, mark: registered || needsCopy ? MARK.NOTICE : MARK.SERVED };
    return { kind: WIRING.OTHER_LINK, mark: MARK.NOTICE };
  }
  if (copy && copy.managed) {
    if (copy.state !== COPY_STATE.FRESH) return { kind: WIRING.COPY, mark: MARK.NOTICE };
    return { kind: WIRING.COPY, mark: copyOnly ? MARK.SERVED : MARK.COPY };
  }
  return { kind: shared > 0 ? WIRING.PARTIAL : WIRING.UNRELATED, mark: MARK.NOTICE };
}

/**
 * The existing `link` command that fixes a folder, as the arguments after "agentforge", or null when there is nothing
 * to fix (a tool that is not used is not a defect) or nothing safe to offer. A plain folder is merged into, never replaced: `--no-preserve` is never offered.
 * `--force` only repoints a link; it never touches the library or the vault.
 */
function fixCommand({ kind, mark, projectRoot, targetId }) {
  if (mark === MARK.SERVED || mark === MARK.COPY || kind === WIRING.FILE || kind === WIRING.ABSENT) return null;
  const base = ['link', '--path', projectRoot, '--target', targetId];
  switch (kind) {
    case WIRING.VAULT_LINK:
    case WIRING.OTHER_LINK:
    case WIRING.BROKEN_LINK:
      return [...base, '--force'];
    case WIRING.LIBRARY_LINK:   // only reaches here for a tool that ignores links: the same source as a copy needs no --force
    case WIRING.COPY:
      return [...base, '--link', 'copy'];
    case WIRING.SET_LINK:       // which set is not known here, so no command is guessed
      return null;
    default:
      return base;
  }
}

module.exports = { WIRING, MARK, COPY_STATE, classifyWiring, fixCommand };
