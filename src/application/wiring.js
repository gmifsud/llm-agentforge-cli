'use strict';
/**
 * Read-only: what each agent's skills folder in a project is, from the rows `inspectProject` already produces.
 * It adds the two facts a row does not hold (does a link read the vault? does an unmanaged folder hold library skills?)
 * and leaves every decision to src/domain/wiring.js. Nothing here writes.
 */
const fs = require('node:fs');
const path = require('node:path');
const { samePath } = require('../infra/fs-inspect');
const { resolvePrimarySource, registeredSources } = require('../infra/paths');
const { nameKey } = require('../domain/kept');
const { TARGETS } = require('../domain/targets');
const { WIRING, MARK, classifyWiring, fixCommand } = require('../domain/wiring');
const { classifyFolder } = require('./adopt');
const { readsOf } = require('./sets');
const { computeLibrary } = require('./sync');

/** Names of the skill folders in `root`, sorted. No digests: reading a folder's names is cheap, hashing 400 skills is not. */
function listSkillNames(root) {
  try {
    return fs.readdirSync(root).filter((name) => fs.existsSync(path.join(root, name, 'SKILL.md'))).sort();
  } catch { return []; }
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The two facts every wiring needs besides the project: the primary vault (none if it cannot be worked out) and whether any source is registered. */
function wiringFacts({ paths, env, config }) {
  let primaryRoot = null, registered = false;
  try { primaryRoot = resolvePrimarySource({ env, paths, config }); } catch { /* --vault style misconfiguration: no vault to compare with */ }
  try { registered = registeredSources(paths) > 0; } catch { /* a corrupt registry is refused where it is used */ }
  return { primaryRoot, registered };
}

/** What a link reads: 'library', 'set', 'vault' (the primary source on its own) or 'other'. */
function readsKind(paths, resolvedTarget, primaryRoot) {
  const kind = readsOf(paths, resolvedTarget).kind;
  if (kind === 'other' && primaryRoot && resolvedTarget && samePath(resolvedTarget, primaryRoot)) return 'vault';
  return kind;
}

/**
 * One wiring per target of an `inspectProject` report, keyed by target id:
 *   { kind, mark, summary, fix: argv | null, detail }
 * `libraryRoot` is the folder the project is deployed from (names a plain folder is compared with);
 * `primaryRoot` is the vault; `registered` says whether any source is registered.
 */
function describeWirings({ report, paths, primaryRoot, libraryRoot, registered }) {
  let names = null;
  const libraryNames = () => (names ??= listSkillNames(libraryRoot));
  const out = {};
  for (const t of report.targets) {
    const folder = t.link.kind;
    const reads = folder === 'link' ? readsKind(paths, t.link.resolvedTarget, primaryRoot) : 'other';
    let sorted = null;
    if (folder === 'directory' && !(t.copy && t.copy.managed)) {
      sorted = classifyFolder({ folder: path.join(report.projectRoot, t.dir, 'skills'), entries: t.link.entries, libraryNames: libraryNames() });
    }
    const { kind, mark } = classifyWiring({ folder, broken: Boolean(t.link.broken), reads, needsCopy: t.needsCopy, copy: t.copy, copyOnly: Boolean(TARGETS[t.id].copyOnly), shared: sorted ? sorted.shared.length : 0, registered });
    const detail = {};
    if (sorted) Object.assign(detail, { entries: t.link.entries.length, own: sorted.own.length, shared: sorted.shared.length, others: sorted.others, incoming: sorted.incoming.length });
    if (t.copy && t.copy.managed) Object.assign(detail, { copyState: t.copy.state, names: t.copy.names.length });
    out[t.id] = { kind, mark, summary: summarise({ kind, mark, row: t, detail }), fix: fixCommand({ kind, mark, projectRoot: report.projectRoot, targetId: t.id }), detail };
  }
  return out;
}

/** One line for the row. Where `inspectProject` already says it well, its text is kept. */
function summarise({ kind, mark, row, detail }) {
  switch (kind) {
    case WIRING.VAULT_LINK:
      return mark === MARK.NOTICE && !row.needsCopy ? 'link to the vault only: sources are registered, so the library holds skills this link does not reach' : row.linkHealth;
    case WIRING.OTHER_LINK:
      return `link to another folder (${row.link.resolvedTarget || row.link.target})`;
    case WIRING.UNRELATED:
      return detail.entries === 0 ? 'empty folder, not the library' : `unrelated folder (${plural(detail.entries, 'entry', 'entries')}, none from the library)`;
    case WIRING.PARTIAL:
      return `unmanaged folder (${detail.shared} of ${plural(detail.entries, 'entry', 'entries')} match library skills; ${plural(detail.incoming, 'library skill')} missing)`;
    default:
      return row.linkHealth;
  }
}

/**
 * The library's skills that a link to the vault does not reach: names in the library but not in the vault, and how many
 * registered sources they come from. Null when there are none. Reads the library as `repo sync` would build it.
 */
function notIncluded({ paths, env, primaryRoot }) {
  const { view } = computeLibrary({ paths, env, cliVault: undefined });
  const vaultNames = new Set(listSkillNames(primaryRoot).map(nameKey));
  const missing = view.entries.filter((e) => !vaultNames.has(nameKey(e.name)));
  if (missing.length === 0) return null;
  return { skills: missing.length, sources: new Set(missing.map((e) => e.source)).size, names: missing.map((e) => e.name).sort() };
}

module.exports = { describeWirings, notIncluded, listSkillNames, wiringFacts };
