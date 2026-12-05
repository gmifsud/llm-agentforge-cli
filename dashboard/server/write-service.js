'use strict';
/**
 * Changes the dashboard can make. Each kind has one planner that returns a
 * plain-language description; apply() re-plans every change against the disk
 * at that moment, refuses if the fresh plan has conflicts, then executes it
 * through the core. A previewed plan is a description, never a permission.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPaths, loadConfig, loadRegistry, resolvePrimarySource } = require('../../src/infra/paths');
const { validateSourceId, deriveSourceId, isGitUrl } = require('../../src/domain/source-id');
const { TARGETS } = require('../../src/domain/targets');
const { AgentforgeError, refused } = require('../../src/domain/errors');
const { checkKeptName, checkDescription, normaliseDescription, distinctOthers, validateKept } = require('../../src/domain/kept');
const { inspectLibrary } = require('../../src/application/health');
const { addSource, removeSource, fetchSources, cacheRootFor, sourceRootFor } = require('../../src/application/sources');
const { syncView } = require('../../src/application/sync');
const { readLock, revisionLookup, snapshot, diffLock } = require('../../src/application/lock');
const setsApp = require('../../src/application/sets');
const { validateSetName, normaliseSet, resolveSet } = require('../../src/domain/sets');
const { buildVars, planProject } = require('../../src/application/project');
const { applyPlan } = require('../../src/deployment/apply');
const { planSetAside, applySetAside, planRestore, applyRestore } = require('../../src/application/set-aside');
const { planAdopt } = require('../../src/application/adopt');
const { planTidy, applyTidy, undoTidy, OP: TIDY_OP } = require('../../src/application/tidy');
const { computeView } = require('../../src/deployment/build-view');
const { discoverSkills } = require('../../src/discovery/discover-skills');
const { createGit } = require('../../src/infra/git');
const { samePath, isWithinLexical, inspectDestination } = require('../../src/infra/fs-inspect');
const { localPath, contained } = require('./read-service');
const { ReadError, ERROR } = require('./constants');
const { nameKey, loadSavedProjects, saveSavedProjects, saveConfig, diffLibrary, saveVerification, skillsBasis } = require('./workspace');
const { verifyTarget, DEFAULT_TOOL, TOOLS } = require('../../src/application/verify');
const { createHash } = require('node:crypto');

const idFor = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
/** Steps whose failure never cancels the others: updating one source, or asking one tool. */
const INDEPENDENT = new Set(['source.fetch', 'project.verify']);
const KINDS = ['source.attach', 'source.detach', 'source.fetch', 'library.prefer', 'library.keep', 'library.unkeep', 'library.rekeep', 'library.order', 'library.rebuild', 'project.add', 'project.forget', 'project.wire', 'project.verify', 'set.save', 'set.remove', 'skill.setaside', 'skill.restore', 'project.adopt', 'user.link', 'tidy.apply', 'tidy.undo'];
/** The file tidy.js writes into each folder of paths.tidiedDir (its MANIFEST constant). */
const TIDY_MANIFEST = 'manifest.json';
/** Most names a tidy line spells out. A longer list is only counted. */
const MAX_NAMES = 20;
/** The core's refusal code when no user-level folder is managed, and the sentence the tray looks for (store.ts HOME_NOT_MANAGED). */
const TIDY_NO_USER_LEVEL = 'TIDY_NO_USER_LEVEL';
const HOME_NOT_MANAGED = 'The home folder is not managed yet.';
const LINK_TYPES = ['auto', 'junction', 'symlink', 'copy'];
const list = (names, max = 6) => names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** ": a, b" for up to MAX_NAMES names, nothing for more (the line already says how many). */
const spelled = (names) => (names.length && names.length <= MAX_NAMES ? `: ${names.join(', ')}` : '');
const driveOf = (p) => { const m = /^([a-z]):/i.exec(path.resolve(p)); return m ? m[1].toUpperCase() : null; };

function bad(message) { return new ReadError(ERROR.INVALID, message, 400); }
function str(value, field, { optional = false, max = 2048 } = {}) {
  if (value === undefined || value === null || value === '') { if (optional) return undefined; throw bad(`${field} is required.`); }
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) throw bad(`${field} must be text.`);
  return value.trim();
}

class WriteService {
  constructor({ homedir = os.homedir(), projects = [process.cwd()], vault, env = process.env, git, verifyRun } = {}) {
    this.paths = createPaths({ homedir, scriptDir: path.resolve(__dirname, '../..') });
    this.env = { AGENTFORGE_VAULT_ROOT: env.AGENTFORGE_VAULT_ROOT };
    this.vault = vault;
    this.sessionProjects = projects.map(p => path.resolve(p));
    this.git = git || createGit();
    this.verifyRun = verifyRun;   // injected in tests; the real one runs the agent tool
  }

  // ─── shared state ──────────────────────────────────────────────────────────
  config() { contained(this.paths.homedir, this.paths.configJson); return loadConfig(this.paths); }
  registry() { contained(this.paths.homedir, this.paths.reposJson); return loadRegistry(this.paths).repositories; }
  primary(config = this.config()) { return resolvePrimarySource({ cliVault: this.vault, env: this.env, paths: this.paths, config }); }
  projects() {
    const saved = loadSavedProjects(this.paths).map(p => ({ path: path.resolve(p), origin: 'saved' }));
    const all = [...this.sessionProjects.map(p => ({ path: p, origin: 'session' })), ...saved];
    const seen = new Set();
    return all.filter(p => { const k = nameKey(p.path); if (seen.has(k)) return false; seen.add(k); return true; })
      .map(p => ({ ...p, id: idFor('project', p.path), name: path.basename(p.path) || p.path }));
  }
  project(id) {
    const p = this.projects().find(x => x.id === id);
    if (!p) throw new ReadError(ERROR.NOT_FOUND, 'That project is not in the list. Refresh and try again.', 404);
    localPath(p.path);
    return p;
  }
  /** The view as agentforge builds it, kept rules included. `over` replaces any computeView input. */
  viewFor(config, over = {}) {
    return computeView({ primaryRoot: this.primary(config), repos: this.registry(), cacheRootFor: r => cacheRootFor(this.paths, r), preferences: {}, sourcePriority: config.sourcePriority,
      kept: config.kept || [], keptDir: this.paths.keptDir, ...over });
  }
  view(config = this.config()) { return this.viewFor(config, { preferences: config.preferences || {} }); }

  /** Validate the change shape, then dispatch. */
  describe(change) {
    if (!change || typeof change !== 'object' || !KINDS.includes(change.kind)) throw bad('Unknown change.');
    const args = change.args && typeof change.args === 'object' ? change.args : {};
    return this[change.kind.replace('.', '_')](args);
  }

  preview(change) {
    try { const d = this.describe(change); return { ...d, kind: change.kind, args: d.args }; }
    catch (e) { return { kind: change?.kind, title: 'This change cannot be made', lines: [], conflicts: [message(e)], ok: false }; }
  }

  apply(changes) {
    if (!Array.isArray(changes) || changes.length === 0 || changes.length > 50) throw bad('Send between 1 and 50 changes.');
    const results = [];
    let stopped = false;
    // A fetch or a check stands alone, so when one cannot be made the rest still run. Anything else depends on what came before.
    const stopsRun = (change) => !INDEPENDENT.has(change?.kind);
    for (const change of changes) {
      if (stopped) { results.push({ kind: change?.kind, title: titleFor(change), status: 'skipped', lines: [], message: 'Not run because an earlier change did not apply.' }); continue; }
      let plan;
      try { plan = this.describe(change); } catch (e) { results.push({ kind: change?.kind, title: titleFor(change), status: 'refused', lines: [], message: message(e) }); stopped = stopsRun(change); continue; }
      if (!plan.ok) { results.push({ kind: change.kind, title: plan.title, status: 'refused', lines: plan.lines, message: plan.conflicts.join(' ') }); stopped = stopsRun(change); continue; }
      try {
        const outcome = plan.run();
        results.push({ kind: change.kind, title: plan.title, status: 'applied', lines: outcome?.lines || plan.lines, message: outcome?.message || '' });
        if (outcome?.failed) { results[results.length - 1].status = 'failed'; stopped = stopsRun(change); }
      } catch (e) {
        results.push({ kind: change.kind, title: plan.title, status: e instanceof AgentforgeError && e.exitCode === 3 ? 'refused' : 'failed', lines: plan.lines, message: message(e) });
        stopped = stopsRun(change);
      }
    }
    return { results };
  }

  // ─── sources ───────────────────────────────────────────────────────────────
  source_attach(args) {
    const location = str(args.location, 'Folder or Git URL');
    const branch = str(args.branch, 'Branch', { optional: true, max: 200 });
    const type = isGitUrl(location) ? 'git' : 'local';
    let resolved = location;
    const conflicts = [], lines = [];
    if (type === 'local') {
      if (!path.isAbsolute(location)) throw bad('Use the full folder path, for example D:\\Repos\\my-skills.');
      resolved = localPath(location);
      const st = inspectDestination(resolved);
      if (st.kind === 'missing') conflicts.push(`${resolved} does not exist.`);
      else if (st.kind === 'file') conflicts.push(`${resolved} is a file, not a folder.`);
      if (samePath(resolved, this.paths.mergedSkills)) conflicts.push('That folder is the library itself; it cannot also be a source.');
      if (isWithinLexical(this.paths.viewsDir, resolved)) conflicts.push('That folder is a skill set, built from the library; it cannot also be a source.');
      if (samePath(resolved, this.primary())) conflicts.push('That folder is your vault; it is already the primary source.');
    }
    const name = str(args.name, 'Name', { optional: true, max: 64 }) || deriveSourceId(location);
    try { validateSourceId(name); } catch { conflicts.push(`"${name}" cannot be used as a name. Use letters, digits, "-", "_" or ".".`); }
    const clash = this.registry().find(r => r.name.toLowerCase() === name.toLowerCase());
    if (clash) conflicts.push(`A source called "${clash.name}" is already attached.`);
    if (type === 'local') {
      lines.push({ tone: 'add', text: `Attach the folder ${resolved} as "${name}"` });
      lines.push({ tone: 'note', text: 'The folder is read in place. Agentforge never writes into it.' });
      if (!conflicts.length) {
        const found = discoverSkills(resolved);
        lines.push({ tone: found.skills.length ? 'note' : 'warn', text: found.skills.length ? `${plural(found.skills.length, 'skill')} found in it` : 'No skills found in it (no folder with a SKILL.md)' });
        const existing = new Set(this.view().entries.map(e => nameKey(e.name)));
        const overlap = found.skills.filter(s => existing.has(nameKey(s.name))).map(s => s.name);
        if (overlap.length) lines.push({ tone: 'warn', text: `${plural(overlap.length, 'skill')} share a name with one you already have: ${list(overlap)}. The one already in the library stays there until you choose otherwise.` });
      }
    } else {
      lines.push({ tone: 'add', text: `Attach the Git repository ${location}${branch ? ` (branch ${branch})` : ''} as "${name}"` });
      lines.push({ tone: 'note', text: 'Its skills are counted after it is downloaded with Fetch updates.' });
    }
    return { title: `Attach ${name}`, lines, conflicts, ok: conflicts.length === 0, args: { location: resolved, name, branch },
      run: () => { addSource({ paths: this.paths, urlOrPath: resolved, name, branch }); } };
  }

  source_detach(args) {
    const name = str(args.name, 'Source', { max: 64 });
    const repo = this.registry().find(r => r.name === name);
    if (!repo) throw new ReadError(ERROR.NOT_FOUND, `No source called "${name}" is attached.`, 404);
    const lines = [{ tone: 'remove', text: `Detach "${name}"` }];
    if (repo.type === 'local') lines.push({ tone: 'note', text: `The folder ${repo.url_or_path} is left exactly as it is.` });
    else lines.push({ tone: 'remove', text: `Delete the downloaded copy in ${cacheRootFor(this.paths, repo)}` });
    const root = sourceRootFor(this.paths, repo);
    if (fs.existsSync(root)) {
      // What leaves is what the library holds now and would not hold without this source: a name another copy
      // takes stays, and a kept copy whose rule stops working (its original becomes the main copy) leaves.
      const config = this.config();
      const now = this.view(config).entries;
      const without = new Set(this.viewFor(config, { preferences: config.preferences || {}, repos: this.registry().filter(r => r.name !== name) }).entries.map(e => nameKey(e.name)));
      const gone = now.filter(e => !without.has(nameKey(e.name)));
      const leaving = gone.filter(e => !e.kept).map(e => e.name);
      if (leaving.length) lines.push({ tone: 'warn', text: `${plural(leaving.length, 'skill')} leave the library when it is rebuilt: ${list(leaving)}` });
      const label = s => (s === 'vault' ? 'your vault' : s);
      for (const e of gone.filter(x => x.kept)) lines.push({ tone: 'remove', text: `The kept copy ${e.name} (${label(e.kept.from.source)}'s ${e.kept.from.skill}) leaves the library at the next rebuild` });
    }
    return { title: `Detach ${name}`, lines, conflicts: [], ok: true, args: { name },
      run: () => { removeSource({ paths: this.paths, name }); } };
  }

  source_fetch(args) {
    const only = str(args.name, 'Source', { optional: true, max: 64 });
    const gits = this.registry().filter(r => r.type === 'git' && (!only || r.name === only));
    if (only && !gits.length) throw new ReadError(ERROR.NOT_FOUND, `No Git source called "${only}" is attached.`, 404);
    const lines = gits.map(r => ({ tone: 'change', text: fs.existsSync(cacheRootFor(this.paths, r)) ? `Update "${r.name}" from ${r.url_or_path}` : `Download "${r.name}" from ${r.url_or_path}` }));
    if (!gits.length) lines.push({ tone: 'note', text: 'No Git sources are attached. Folder sources are always read in place.' });
    if (gits.length) lines.push({ tone: 'warn', text: 'Fetching can immediately change skill content already linked into the library, sets and projects, even before a rebuild.' });
    lines.push({ tone: 'note', text: 'Rebuilding updates library membership and collision choices.' });
    return { title: only ? `Fetch updates for ${only}` : 'Fetch updates', lines, conflicts: [], ok: true, args: { name: only },
      run: () => {
        const results = fetchSources({ paths: this.paths, git: this.git, only });
        const out = results.filter(r => r.status !== 'skipped').map(r => r.status === 'failed'
          ? { tone: 'warn', text: `"${r.name}" could not be fetched: ${r.error}` }
          : { tone: 'change', text: `"${r.name}" ${r.status === 'cloned' ? 'downloaded' : 'up to date'}${r.revision ? ` at ${r.revision}` : ''}` });
        return { lines: out, failed: results.some(r => r.status === 'failed') };
      } };
  }

  // ─── library ───────────────────────────────────────────────────────────────
  library_prefer(args) {
    const skill = str(args.skill, 'Skill', { max: 200 });
    const source = str(args.source, 'Source', { optional: true, max: 64 });
    const config = this.config();
    const clashOf = () => this.viewFor(config).clashes.find(c => nameKey(c.name) === nameKey(skill));
    const isThis = r => nameKey(r.from.skill) === nameKey(skill);
    const dropped = (config.kept || []).filter(isThis);
    const clash = clashOf();
    if (!clash) throw bad(`Only one source provides "${skill}", so there is nothing to choose.`);
    if (source && !clash.candidates.some(c => c.source === source)) throw bad(`"${source}" does not provide "${skill}".`);
    const label = s => (s === 'vault' ? 'your vault' : s);
    const lines = [source
      ? { tone: 'change', text: `Use the ${skill} from ${label(source)} in the library` }
      : { tone: 'change', text: `Go back to the source order for ${skill} (${label(clash.winner)} wins)` }];
    if (source) lines.push({ tone: 'note', text: 'Your choice is tied to the current content of each copy. If one of them changes later, you will be asked to look again.' });
    // Choosing one copy is the explicit way to let the others go, so each kept copy leaving the library is named.
    for (const r of dropped) lines.push({ tone: 'remove', text: `The kept copy ${r.name} (${label(r.from.source)}'s ${skill}) leaves the library at the next rebuild` });
    lines.push({ tone: 'note', text: 'Saved in ~/.agentforge/config.json. The command line uses the same choice.' });
    return { title: `Choose ${skill}`, lines, conflicts: [], ok: true, args: { skill, source },
      run: () => {
        const fresh = this.config();
        const prefs = { ...(fresh.preferences || {}) };
        for (const k of Object.keys(prefs)) if (nameKey(k) === nameKey(skill)) delete prefs[k];
        // Pin the choice to the content of every candidate as it is right now (re-read at apply time).
        const now = clashOf();
        if (source) prefs[skill] = { source, digests: Object.fromEntries((now ? now.candidates : []).map(c => [c.source, c.digest])), chosenAt: new Date().toISOString() };
        const next = { ...fresh, preferences: prefs };
        if (!Object.keys(prefs).length) delete next.preferences;
        const rules = (fresh.kept || []).filter(r => !isThis(r));
        if (rules.length) next.kept = rules; else delete next.kept;
        saveConfig(this.paths, next);
      } };
  }

  /**
   * Keep every distinct copy of a clash: `main` keeps the plain name (pinned as a choice) and each other distinct
   * content gets a kept copy under its own name. Replaces every rule this clash already has.
   */
  library_keep(args) {
    const skill = str(args.skill, 'Skill', { max: 200 });
    const main = str(args.main, 'Main copy', { max: 64 });
    if (!Array.isArray(args.keep) || args.keep.length > 50) throw bad('Send the copies to keep.');
    const text = (v, max) => (typeof v === 'string' && v.length <= max && !v.includes('\0') ? v.trim() : '');
    const entries = args.keep.map(k => {
      if (!k || typeof k !== 'object') throw bad('Each kept copy needs a source, a name and a description.');
      return { source: str(k.source, 'Source', { max: 64 }), name: text(k.name, 200), description: normaliseDescription(text(k.description, 5000)) };
    });
    const config = this.config();
    const isThis = r => nameKey(r.from.skill) === nameKey(skill);
    const others = (config.kept || []).filter(r => !isThis(r));
    const view = this.viewFor(config, { kept: others });
    const clash = view.clashes.find(c => nameKey(c.name) === nameKey(skill));
    if (!clash) throw bad(`Only one source provides "${skill}", so there is nothing to keep.`);
    const plain = clash.name;
    if (!clash.candidates.some(c => c.source === main)) throw bad(`"${main}" does not provide "${plain}".`);
    const owner = s => (s === 'vault' ? "Your vault's" : `${s}'s`);
    const current = Object.fromEntries(clash.candidates.map(c => [c.source, c.digest]));
    const conflicts = [], lines = [];

    // The caller may carry the digests it looked at; a copy that no longer matches means the preview is out of date.
    if (args.digests && typeof args.digests === 'object') {
      for (const c of clash.candidates) if (args.digests[c.source] !== c.digest) conflicts.push(`${owner(c.source)} ${plain} changed since you looked. Look at the clash again.`);
    }

    // Every distinct content other than the main's needs exactly one entry, named for its highest-ranked holder.
    const rows = distinctOthers(clash.candidates.map(c => ({ source: c.source, digest: c.digest, winner: c.source === main })), view.order);
    const rowOf = new Map(), twinOf = new Map();
    for (const row of rows) { rowOf.set(row.source, row); for (const s of row.also) twinOf.set(s, row); }
    const seen = new Set();
    for (const e of entries) {
      if (seen.has(e.source)) conflicts.push(`${owner(e.source)} copy is listed twice.`);
      seen.add(e.source);
      if (!clash.candidates.some(c => c.source === e.source)) conflicts.push(`"${e.source}" does not provide "${plain}".`);
      else if (e.source === main) conflicts.push(`${owner(main)} copy is the main one. It keeps the plain name and needs no kept copy.`);
      else if (twinOf.has(e.source)) conflicts.push(`${owner(e.source)} ${plain} is the same as ${twinOf.get(e.source).source}'s. Use ${twinOf.get(e.source).source} for that copy.`);
      else if (!rowOf.has(e.source)) conflicts.push(`${owner(e.source)} ${plain} is the same as the main copy. It needs no kept copy.`);
    }
    for (const row of rows) {
      if (row.digest === null) conflicts.push(`${owner(row.source)} ${plain} cannot be read, so it cannot be kept.`);
      if (!entries.some(e => e.source === row.source)) conflicts.push(`${owner(row.source)} ${plain} differs from the main copy and needs a kept name.`);
    }

    const taken = new Set([...view.entries.map(e => nameKey(e.name)), ...others.map(r => nameKey(r.name))]);
    for (const e of entries) {
      const nameProblem = checkKeptName(e.name, plain, taken);
      if (nameProblem) conflicts.push(`${e.name || 'A kept copy'}: ${nameProblem}.`);
      taken.add(nameKey(e.name));
      const descriptionProblem = checkDescription(e.description);
      if (descriptionProblem) conflicts.push(`The description of ${e.name || `${owner(e.source)} copy`} ${descriptionProblem}.`);
    }
    const rulesAt = at => rows.map(row => {
      const e = entries.find(x => x.source === row.source);
      return { name: e.name, from: { skill: plain, source: row.source }, description: e.description, digest: row.digest, keptAt: at };
    });
    if (!conflicts.length) {
      try { validateKept([...others, ...rulesAt(new Date().toISOString())], this.paths.configJson); } catch (e) { conflicts.push(message(e)); }
    }

    if (!conflicts.length) {
      lines.push({ tone: 'change', text: `${owner(main)} \`${plain}\` keeps the name \`${plain}\`.` });
      for (const row of rows) {
        const e = entries.find(x => x.source === row.source);
        lines.push({ tone: 'add', text: row.also.length
          ? `${[row.source, ...row.also].join(' and ')} are the same; kept once as \`${e.name}\`.`
          : `${owner(row.source)} \`${plain}\` is kept as \`${e.name}\`.` });
      }
      // Rules this clash already has are all replaced; name each one that does not come back as it was.
      const existing = (config.kept || []).filter(isThis);
      for (const r of existing) {
        const same = rows.some(row => row.source === r.from.source && entries.find(x => x.source === row.source)?.name === r.name);
        if (same) continue;
        lines.push({ tone: 'remove', text: r.from.source === main
          ? `The kept copy ${r.name} leaves the library; its content now has the plain name ${plain}`
          : `The kept copy ${r.name} leaves the library at the next rebuild` });
      }
      const net = rows.length - existing.length;
      if (net !== 0) lines.push({ tone: 'note', text: `Agents will see ${plural(Math.abs(net), net > 0 ? 'more skill' : 'fewer skill', net > 0 ? 'more skills' : 'fewer skills')} once the library is rebuilt. Nothing in any source changes.` });
      if (!inspectLibrary({ root: this.paths.mergedSkills, config }).budget.fits) lines.push({ tone: 'warn', text: 'The listing is already over its budget; one more description makes that slightly worse.' });
      lines.push({ tone: 'note', text: 'Saved in ~/.agentforge/config.json. The command line uses the same rules.' });
    }
    return { title: `Keep every copy of ${plain}`, lines, conflicts, ok: conflicts.length === 0, args: { skill: plain, main, keep: entries, digests: current },
      run: () => {
        const fresh = this.config();
        const now = this.viewFor(fresh, { kept: [] }).clashes.find(c => nameKey(c.name) === nameKey(plain));
        const same = now && now.candidates.length === Object.keys(current).length && now.candidates.every(c => current[c.source] === c.digest);
        if (!same) throw refused('KEPT_CHANGED', `${plain} changed since you looked. Look at the clash again.`);
        const prefs = { ...(fresh.preferences || {}) };
        for (const k of Object.keys(prefs)) if (nameKey(k) === nameKey(plain)) delete prefs[k];
        const at = new Date().toISOString();
        prefs[plain] = { source: main, digests: current, chosenAt: at };
        const kept = [...(fresh.kept || []).filter(r => !isThis(r)), ...rulesAt(at)];
        try { validateKept(kept, this.paths.configJson); } catch (e) { throw refused('CONFIG_INVALID', message(e)); }
        saveConfig(this.paths, { ...fresh, preferences: prefs, kept });
      } };
  }

  /** Stop keeping one copy. The original stays wherever it is; only the renamed copy leaves the library. */
  library_unkeep(args) {
    const name = str(args.name, 'Kept copy', { max: 200 });
    const rule = (this.config().kept || []).find(r => nameKey(r.name) === nameKey(name));
    if (!rule) throw new ReadError(ERROR.NOT_FOUND, `No kept copy called "${name}".`, 404);
    const label = s => (s === 'vault' ? 'your vault' : s);
    const lines = [
      { tone: 'remove', text: `Remove the kept copy ${rule.name} (${label(rule.from.source)}'s ${rule.from.skill}). Agents lose that copy after the rebuild.` },
      { tone: 'note', text: 'The original skill is not touched.' },
    ];
    return { title: `Stop keeping ${rule.name}`, lines, conflicts: [], ok: true, args: { name: rule.name },
      run: () => {
        const fresh = this.config();
        const kept = (fresh.kept || []).filter(r => nameKey(r.name) !== nameKey(rule.name));
        const next = { ...fresh };
        if (kept.length) next.kept = kept; else delete next.kept;
        saveConfig(this.paths, next);
      } };
  }

  /**
   * Accept that a kept copy's original changed: re-pin the rule to the original as it is now, optionally with a new
   * description, and re-pin the clash's own choice too, so one change to an original leaves one row to look at.
   */
  library_rekeep(args) {
    const name = str(args.name, 'Kept copy', { max: 200 });
    const hasDescription = typeof args.description === 'string';
    const description = hasDescription ? normaliseDescription(args.description) : null;
    const config = this.config();
    const rule = (config.kept || []).find(r => nameKey(r.name) === nameKey(name));
    if (!rule) throw new ReadError(ERROR.NOT_FOUND, `No kept copy called "${name}".`, 404);
    const label = s => (s === 'vault' ? 'your vault' : s);
    const clashOf = cfg => this.viewFor(cfg, { preferences: cfg.preferences || {} }).clashes.find(c => nameKey(c.name) === nameKey(rule.from.skill));
    const conflicts = [];
    const original = clashOf(config)?.candidates.find(c => c.source === rule.from.source);
    if (!original) conflicts.push('The original is gone; remove the copy instead.');
    else if (original.digest === null) conflicts.push(`${label(rule.from.source)}'s ${rule.from.skill} cannot be read, so it cannot be re-pinned.`);
    if (hasDescription) {
      const problem = checkDescription(description);
      if (problem) conflicts.push(`The description of ${rule.name} ${problem}.`);
    }
    const lines = conflicts.length ? [] : [
      { tone: 'change', text: `${rule.name} now follows ${label(rule.from.source)}'s ${rule.from.skill} as it is today.` },
      hasDescription ? { tone: 'change', text: 'The description is replaced.' } : { tone: 'note', text: 'The description stays as it is.' },
      { tone: 'note', text: 'Saved in ~/.agentforge/config.json. The copy is rebuilt with the next library rebuild.' },
    ];
    return { title: `Keep ${rule.name} as it is`, lines, conflicts, ok: conflicts.length === 0, args: { name: rule.name, ...(hasDescription ? { description } : {}), ...(original?.digest ? { digest: original.digest } : {}) },
      run: () => {
        const fresh = this.config();
        const current = (fresh.kept || []).find(r => nameKey(r.name) === nameKey(rule.name));
        if (!current) throw refused('KEPT_CHANGED', `${rule.name} is no longer kept. Look again.`);
        const clash = clashOf(fresh);
        const now = clash?.candidates.find(c => c.source === current.from.source);
        if (!now || now.digest === null) throw refused('KEPT_CHANGED', 'The original is gone; remove the copy instead.');
        if (typeof args.digest === 'string' && args.digest !== now.digest) throw refused('KEPT_CHANGED', `${rule.from.skill} changed since you looked. Look at it again.`);
        const kept = (fresh.kept || []).map(r => (r === current ? { ...r, digest: now.digest, ...(hasDescription ? { description } : {}) } : r));
        const next = { ...fresh, kept };
        const prefs = fresh.preferences || {};
        const prefKey = Object.keys(prefs).find(k => nameKey(k) === nameKey(rule.from.skill));
        if (prefKey && prefs[prefKey] && typeof prefs[prefKey] === 'object' && prefs[prefKey].digests) {
          next.preferences = { ...prefs, [prefKey]: { ...prefs[prefKey], digests: Object.fromEntries(clash.candidates.map(c => [c.source, c.digest])) } };
        }
        try { validateKept(kept, this.paths.configJson); } catch (e) { throw refused('CONFIG_INVALID', message(e)); }
        saveConfig(this.paths, next);
      } };
  }

  /** Which source wins when two have the same skill. A per-skill choice still beats the order. */
  library_order(args) {
    const order = Array.isArray(args.order) ? args.order : null;
    if (!order || order.length > 200 || order.some(k => typeof k !== 'string' || !k || k.length > 64)) throw bad('Send the sources in the order you want.');
    const config = this.config();
    const repos = this.registry();
    const known = new Set(['vault', ...repos.map(r => r.name)]);
    const unknown = order.filter(k => !known.has(k));
    if (unknown.length) throw bad(`Not an attached source: ${list(unknown)}.`);
    if (new Set(order).size !== order.length) throw bad('A source appears twice in the order.');
    const label = s => (s === 'vault' ? 'your vault' : s);
    const viewWith = sourcePriority => this.viewFor(config, { repos, preferences: config.preferences || {}, sourcePriority });
    const before = new Map(viewWith(config.sourcePriority).entries.map(e => [nameKey(e.name), e.source]));
    const after = viewWith(order);
    const flips = after.entries.filter(e => before.has(nameKey(e.name)) && before.get(nameKey(e.name)) !== e.source);
    const lines = [{ tone: 'change', text: `Use this order when two sources have the same skill: ${after.order.map(label).join(', then ')}` }];
    if (flips.length) {
      const byWinner = new Map();
      for (const f of flips) byWinner.set(f.source, [...(byWinner.get(f.source) || []), f.name]);
      for (const [source, names] of byWinner) lines.push({ tone: 'change', text: `${plural(names.length, 'skill')} switch to ${label(source)}: ${list(names.sort())}` });
    } else lines.push({ tone: 'note', text: 'No skill changes hands with this order.' });
    if (after.order[0] !== 'vault') lines.push({ tone: 'warn', text: 'Your vault is no longer first. Where a source above it has the same skill, that source\'s version is used.' });
    const kept = after.clashes.filter(c => c.by === 'choice').length;
    if (kept) lines.push({ tone: 'note', text: `${plural(kept, 'skill')} you chose by hand keep your choice.` });
    lines.push({ tone: 'note', text: 'Saved in ~/.agentforge/config.json. The command line uses the same order.' });
    return { title: 'Set source order', lines, conflicts: [], ok: true, args: { order },
      run: () => { saveConfig(this.paths, { ...this.config(), sourcePriority: order }); } };
  }

  library_rebuild() {
    const config = this.config();
    const repos = this.registry();
    const view = this.view(config);
    contained(this.paths.homedir, this.paths.mergedSkills);
    const d = diffLibrary(this.paths.mergedSkills, view.entries);
    const lines = [], conflicts = [];
    const missing = repos.filter(r => !fs.existsSync(sourceRootFor(this.paths, r))).map(r => r.name);
    if (missing.length) lines.push({ tone: 'warn', text: `${list(missing)} ${missing.length === 1 ? 'is' : 'are'} not available yet, so ${missing.length === 1 ? 'its' : 'their'} skills will be missing. Fetch updates first.` });
    if (d.invalid) conflicts.push(`${this.paths.mergedSkills} is not a folder of links. Move it aside, then rebuild.`);
    if (!d.built) lines.push({ tone: 'add', text: `Create the library with ${plural(view.entries.length, 'skill')}` });
    else {
      if (d.add.length) lines.push({ tone: 'add', text: `Add ${plural(d.add.length, 'skill')}: ${list(d.add)}` });
      if (d.change.length) lines.push({ tone: 'change', text: `Switch ${plural(d.change.length, 'skill')} to another source: ${list(d.change)}` });
      if (d.remove.length) lines.push({ tone: 'remove', text: `Remove ${plural(d.remove.length, 'skill')}: ${list(d.remove)}` });
      if (d.inSync) lines.push({ tone: 'note', text: `Already up to date with ${plural(view.entries.length, 'skill')}` });
    }
    // The library is links, so a source file can change a skill without any link changing. The record of the last build says which.
    const since = diffLock(readLock(this.paths), snapshot(view.entries, revisionLookup({ repos, git: this.git, rootFor: r => sourceRootFor(this.paths, r) })));
    if (since.changed.length) lines.push({ tone: 'change', text: `Content changed since the last build in ${plural(since.changed.length, 'skill')}: ${list(since.changed)}` });
    lines.push({ tone: 'note', text: 'Projects wired to the library see the result immediately.' });
    return { title: 'Rebuild the library', lines, conflicts, ok: conflicts.length === 0, args: {},
      run: () => {
        const res = syncView({ paths: this.paths, env: this.env, cliVault: this.vault, fetch: false, git: this.git });
        const out = [{ tone: 'add', text: `Library rebuilt with ${plural(res.linked, 'skill')}` }];
        if (res.kept.leftover) out.push({ tone: 'warn', text: `The previous kept copies at ${res.kept.leftover} could not be removed. Delete that folder before the next rebuild.` });
        for (const dir of [...(res.kept.stale || []), ...(res.adapted.stale || [])]) out.push({ tone: 'warn', text: `An earlier build left ${dir}, which could not be removed. Check it and delete it by hand.` });
        return { lines: out };
      } };
  }

  // ─── sets ─────────────────────────────────────────────────────────────────
  /** Create a set, or replace the rules of one. The set is built at once, from the library's winners. */
  set_save(args) {
    const name = validateSetName(str(args.name, 'Set', { max: 64 }));
    const rules = normaliseSet({ rules: Array.isArray(args.rules) ? args.rules : [] }).rules;
    const replace = args.replace === true;
    const config = this.config();
    const exists = Boolean(setsApp.loadSets(this.paths).sets[name]);
    const lines = [], conflicts = [];
    if (exists && !replace) conflicts.push(`A set called "${name}" already exists.`);
    if (!rules.some(r => !r.exclude)) conflicts.push('Add at least one rule that includes skills.');
    const resolved = resolveSet({ rules }, setsApp.describeEntries(this.view(config).entries));
    for (const r of resolved.unmatched) conflicts.push(`The rule ${r.type}:${r.value} selects no skill.`);
    const count = resolved.entries.length;
    const budget = setsApp.setBudget(resolved.entries, { budgetChars: config.listingBudgetChars, contextTokens: config.contextTokens });
    lines.push({ tone: exists ? 'change' : 'add', text: exists ? `Replace the rules of the set "${name}": it will hold ${plural(count, 'skill')}` : `Create the set "${name}" with ${plural(count, 'skill')}` });
    lines.push(budget.fits
      ? { tone: 'note', text: 'Every description fits, so an agent can pick any of these skills on its own.' }
      : { tone: 'warn', text: `About ${budget.kept} of ${budget.entries} descriptions fit. The rest can still be called by name, but agents will not pick them on their own.` });
    lines.push({ tone: 'note', text: `Builds a folder of links at ${setsApp.setView(this.paths, name)}. No skill is copied or edited.` });
    if (exists) {
      const readers = setsApp.agentsReading({ paths: this.paths, name, projects: this.projects().map(p => p.path) });
      if (readers.length) lines.push({ tone: 'note', text: `${plural(readers.length, 'agent')} read it and will see the new list at once.` });
    }
    return { title: exists ? `Update the set ${name}` : `Create the set ${name}`, lines, conflicts, ok: conflicts.length === 0, args: { name, rules, replace },
      run: () => {
        const made = setsApp.createSet({ paths: this.paths, name, rules, entries: this.view().entries, force: replace });
        return { lines: [{ tone: 'add', text: `Set "${name}" built with ${plural(made.linked, 'skill')}` }] };
      } };
  }

  /** Remove a set and its folder of links. Refused while an agent reads it. */
  set_remove(args) {
    const name = str(args.name, 'Set', { max: 64 });
    const exists = Boolean(setsApp.loadSets(this.paths).sets[name]);
    const conflicts = [];
    const lines = [{ tone: 'remove', text: `Remove the set "${name}" and its folder of links` }, { tone: 'note', text: 'The skills themselves are not touched.' }];
    if (!exists) conflicts.push(`No set called "${name}".`);
    else {
      const readers = setsApp.agentsReading({ paths: this.paths, name, projects: this.projects().map(p => p.path) });
      if (readers.length) conflicts.push(`The set "${name}" is read by ${plural(readers.length, 'agent')}: ${list(readers.map(r => `${path.basename(r.project)} (${r.target})`))}. Point them elsewhere first.`);
    }
    return { title: `Remove the set ${name}`, lines, conflicts, ok: conflicts.length === 0, args: { name },
      run: () => { setsApp.removeSet({ paths: this.paths, name, projects: this.projects().map(p => p.path) }); } };
  }

  // ─── hidden personal skills ────────────────────────────────────────────────
  /** Move a personal skill that hides a library skill of the same name out of the way. Nothing is deleted. */
  skill_setaside(args) {
    const tool = str(args.tool, 'Tool', { max: 32 });
    const name = str(args.name, 'Skill', { max: 200 });
    const plan = planSetAside({ paths: this.paths, tool, name, libraryNames: this.view().entries.map(e => e.name) });
    // A personal skill is often a link (another tool manages the folder). Then the link moves and its target is never touched.
    const isLink = plan.ok && inspectDestination(plan.from).kind === 'link';
    const lines = plan.ok ? [
      { tone: 'change', text: `Move your personal ${tool} skill ${name} from ${plan.from} to ${plan.to}` },
      isLink ? { tone: 'note', text: 'This is a link. Nothing is deleted or copied: the link moves, and what it points to is not touched.' }
        : { tone: 'note', text: 'Nothing is deleted or copied. The folder moves whole, with every file as it is.' },
      { tone: 'note', text: `Restore puts it back. The library's ${name} is used in its place while it is set aside.` },
    ] : [];
    return { title: `Set aside ${name}`, lines, conflicts: plan.conflicts, ok: plan.ok, args: { tool, name },
      run: () => { applySetAside(plan); return { lines: [{ tone: 'change', text: `${name} set aside at ${plan.to}` }] }; } };
  }

  /** Put a set-aside personal skill back where it came from. */
  skill_restore(args) {
    const tool = str(args.tool, 'Tool', { max: 32 });
    const name = str(args.name, 'Skill', { max: 200 });
    const plan = planRestore({ paths: this.paths, tool, name });
    const lines = plan.ok ? [
      { tone: 'change', text: `Move ${name} back from ${plan.from} to ${plan.to}` },
      { tone: 'note', text: `Nothing is deleted. It goes back exactly as it was, and it will hide the library's ${name} again.` },
    ] : [];
    return { title: `Restore ${name}`, lines, conflicts: plan.conflicts, ok: plan.ok, args: { tool, name },
      run: () => { applyRestore(plan); return { lines: [{ tone: 'change', text: `${name} restored to ${plan.to}` }] }; } };
  }

  // ─── projects ──────────────────────────────────────────────────────────────
  project_add(args) {
    const raw = str(args.path, 'Project folder');
    if (!path.isAbsolute(raw)) throw bad('Use the full folder path, for example D:\\Repos\\my-app.');
    const folder = localPath(raw);
    const conflicts = [];
    const st = inspectDestination(folder);
    if (st.kind === 'missing') conflicts.push(`${folder} does not exist.`);
    else if (st.kind === 'file') conflicts.push(`${folder} is a file, not a folder.`);
    if (this.projects().some(p => samePath(p.path, folder))) conflicts.push('That folder is already in the list.');
    const lines = [{ tone: 'add', text: `Add ${folder} to your projects` }, { tone: 'note', text: 'Nothing in the folder changes until you wire it.' }];
    return { title: `Add ${path.basename(folder) || folder}`, lines, conflicts, ok: conflicts.length === 0, args: { path: folder },
      run: () => { const saved = loadSavedProjects(this.paths); saved.push(folder); saveSavedProjects(this.paths, saved); } };
  }

  project_forget(args) {
    const p = this.projects().find(x => x.id === str(args.projectId, 'Project', { max: 64 }));
    if (!p) throw new ReadError(ERROR.NOT_FOUND, 'That project is not in the list.', 404);
    const conflicts = p.origin === 'session' ? ['This project was given with --project when the dashboard started. Restart without it to remove it.'] : [];
    return { title: `Remove ${p.name} from the list`, ok: !conflicts.length, conflicts, args: { projectId: p.id },
      lines: [{ tone: 'remove', text: `Stop showing ${p.path}` }, { tone: 'note', text: 'Nothing in the folder changes. Existing links stay as they are.' }],
      run: () => { saveSavedProjects(this.paths, loadSavedProjects(this.paths).filter(x => !samePath(x, p.path))); } };
  }

  /** Ask the agent tool itself whether it sees the wired skills. Writes nothing in the project. */
  project_verify(args) {
    const p = this.project(str(args.projectId, 'Project', { max: 64 }));
    const target = str(args.target, 'Agent', { max: 32 });
    if (!TARGETS[target]) throw bad(`Unknown agent "${target}".`);
    const tool = DEFAULT_TOOL[target];
    const who = TOOL_NAMES[tool] || tool;
    const dotDir = path.join(p.path, TARGETS[target].dir);
    const conflicts = [];
    const st = inspectDestination(path.join(dotDir, 'skills'));
    if (st.kind === 'missing') conflicts.push(`${TARGETS[target].dir}/skills does not exist yet. Wire the agent first.`);
    else if (st.kind === 'link' && st.broken) conflicts.push(`${TARGETS[target].dir}/skills is a broken link. Repoint it first.`);
    const lines = [{ tone: 'note', text: `Ask ${who} whether it sees the skills in ${p.name}` }];
    lines.push(TOOLS[tool].asks
      ? { tone: 'warn', text: `Sends one short question to ${who}, on your account with that tool. It is told not to read files or run commands.` }
      : { tone: 'note', text: `Runs ${who}'s own skill listing. No question is sent to a model.` });
    lines.push({ tone: 'note', text: 'Nothing in the project changes. The answer is saved so the board can show it.' });
    return { title: `Check ${who} in ${p.name}`, lines, conflicts, ok: conflicts.length === 0, args: { projectId: p.id, target },
      run: () => {
        const r = verifyTarget({ projectRoot: p.path, target, tool, ...(this.verifyRun ? { run: this.verifyRun } : {}) });
        saveVerification(this.paths, p.path, target, { level: r.level, tool: r.tool, detail: r.detail, at: new Date().toISOString(), basis: skillsBasis(dotDir) });
        const good = r.level === 'verified';
        const out = [{ tone: good ? 'add' : 'warn', text: good ? `${who} sees the skills: ${r.detail.replace(/^\S+ /, '')}` : `${who} did not confirm it: ${r.detail}` }];
        if (r.sampled.length) out.push({ tone: 'note', text: `Asked about: ${r.sampled.join(', ')}` });
        if (r.level === 'not-listed' && TARGETS[target].copyOnly !== true && tool === 'antigravity') out.push({ tone: 'note', text: 'Antigravity does not follow links. Give it a copy.' });
        return { lines: out, message: good ? '' : 'Checked; the tool did not confirm it sees the skills.' };
      } };
  }

  /** Adopt a project's own skills folder: the library's missing skills are copied in beside the owner's. */
  project_adopt(args) {
    const p = this.project(str(args.projectId, 'Project', { max: 64 }));
    const target = str(args.target, 'Agent', { max: 32 });
    if (!TARGETS[target]) throw bad(`Unknown agent "${target}".`);
    const plan = planAdopt({ projectRoot: p.path, target: TARGETS[target], libraryRoot: this.paths.mergedSkills });
    const lines = [];
    if (plan.ok) {
      const dir = rel(p.path, plan.folder);
      for (const a of plan.actions) lines.push(describeAction(a, p.path, this.paths.mergedSkills, this.primary()));
      if (plan.own.length) lines.push({ tone: 'note', text: `Your own skills stay as they are: ${list(plan.own)}` });
      if (plan.shared.length) lines.push({ tone: 'note', text: `${list(plan.shared)} ${plan.shared.length === 1 ? 'is' : 'are'} in the library too: yours is kept and the library's is not copied.` });
      lines.push({ tone: 'note', text: 'Nothing of yours is moved, replaced or deleted. Agentforge records which skills it added, so a later Refresh copy touches only those.' });
      if (plan.incoming.length) lines.push({ tone: 'warn', text: `Adds ${plural(plan.incoming.length, 'folder')} to ${dir}, which git shows as untracked files until you commit or ignore them.` });
    }
    return { title: `Adopt ${TARGETS[target].dir}/skills in ${p.name}`, lines, conflicts: plan.conflicts, ok: plan.ok, args: { projectId: p.id, target },
      run: () => {
        applyPlan({ target, actions: plan.actions, conflicts: [], notes: plan.notes });
        return { lines: [{ tone: 'add', text: `Adopted ${rel(p.path, plan.folder)}: ${plural(plan.incoming.length, 'skill')} added beside yours` }] };
      } };
  }

  project_wire(args) {
    const p = this.project(str(args.projectId, 'Project', { max: 64 }));
    const targets = Array.isArray(args.targets) ? [...new Set(args.targets)] : [];
    if (!targets.length || targets.some(t => !TARGETS[t])) throw bad(`Choose at least one agent: ${Object.keys(TARGETS).join(', ')}.`);
    const link = args.link === undefined ? 'auto' : args.link;
    if (!LINK_TYPES.includes(link)) throw bad('Unknown link type.');
    const writeDocs = args.writeDocs !== false;
    const repoint = args.repoint === true;
    // The folder the agent is linked to: the library, or one set's folder of links.
    const setName = args.set === undefined || args.set === null ? null : str(args.set, 'Set', { max: 64 });
    const library = setName ? setsApp.setView(this.paths, setName) : this.paths.mergedSkills;
    const label = setName ? `the set ${setName}` : 'the library';
    const lines = [], conflicts = [];
    const libState = inspectDestination(library);
    const libraryReady = libState.kind === 'directory';
    if (setName && !setsApp.loadSets(this.paths).sets[setName]) conflicts.push(`No set called "${setName}".`);
    else if (!libraryReady) conflicts.push(setName ? `The set "${setName}" has not been built yet.` : 'The library has not been built yet. Rebuild the library first.');
    // One call for all chosen agents: the core writes a shared instruction file once and plans a shared
    // folder once (as a copy when any agent sharing it cannot follow links).
    const chosen = libraryReady ? planProject({
      projectRoot: p.path, targetSelector: targets, vars: buildVars({ projectRoot: p.path, env: {} }), templatesDir: this.paths.templatesDir,
      vaultRoot: library, linkType: link, preserve: true, force: repoint, platform: process.platform, withDoc: writeDocs,
    }) : [];
    for (const plan of chosen) {
      const t = TARGETS[plan.target];
      for (const a of plan.actions) lines.push(describeAction(a, p.path, library, this.primary(), label));
      for (const n of plan.notes) lines.push({ tone: 'note', text: `${t.id}: ${humanNote(n, label)}` });
      for (const c of plan.conflicts) conflicts.push(`${t.id}: ${humanConflict(c, repoint)}`);
    }
    if (setName && libraryReady && lines.some(l => l.tone !== 'note')) {
      // A set holds fewer skills, so say plainly what the agent will not have: not even by name.
      const total = this.view().entries.length, inSet = fs.readdirSync(library).length;
      const who = targets.map(t => TOOL_NAMES[t] || t).join(' and ');
      lines.push({ tone: 'warn', text: `${who} will see ${plural(inSet, 'skill')}.${total > inSet ? ` The other ${total - inSet} are not available in this project at all, not even by name.` : ''}` });
    }
    if (libraryReady && !lines.some(l => l.tone !== 'note')) lines.push({ tone: 'note', text: 'Already wired. Nothing to change.' });
    return { title: `Wire ${p.name}`, lines, conflicts, ok: conflicts.length === 0, args: { projectId: p.id, targets, link, writeDocs, repoint, ...(setName ? { set: setName } : {}) },
      // apply() was called with a plan built moments ago by describe(); applyPlan re-checks every precondition.
      run: () => {
        for (const plan of chosen) applyPlan(plan);
        const changed = chosen.filter(plan => plan.actions.some(a => a.kind !== 'append-gitignore')).map(plan => plan.target);
        const hints = [...new Set(changed.map(t => RELOAD[t]).filter(Boolean))].map(text => ({ tone: 'note', text }));
        return { lines: [...lines, ...(hints.length ? [{ tone: 'note', text: 'To use them in a session that is already open:' }, ...hints] : [])] };
      } };
  }

  /**
   * Wire one agent's skills folder in the home folder, the one every project of that agent reads. Only `target` and
   * `set` are read. Whatever else the request carries (a force, a no-preserve, a path) is dropped, so a stray field
   * cannot replace the folder: it is always merged into, and what is there is kept.
   */
  user_link(args) {
    const target = str(args.target, 'Agent', { max: 64 });
    if (!TARGETS[target]) throw bad(`Choose an agent: ${Object.keys(TARGETS).join(', ')}.`);
    const setName = args.set === undefined || args.set === null ? null : str(args.set, 'Set', { max: 64 });
    const home = this.paths.homedir;
    localPath(home);
    const lines = [], conflicts = [];
    let library = this.paths.mergedSkills, label = 'the library';
    if (setName) {
      label = `the set ${setName}`;
      try { library = setsApp.viewForLink(this.paths, setName); }
      catch (e) { if (e instanceof AgentforgeError) { library = null; conflicts.push(e.message); } else throw e; }
    } else if (inspectDestination(library).kind !== 'directory') {
      library = null;
      conflicts.push('The library has not been built yet. Rebuild the library first.');
    }
    const [plan] = library ? planProject({
      projectRoot: home, targetSelector: [target], vars: buildVars({ projectRoot: home, env: {} }), templatesDir: this.paths.templatesDir,
      vaultRoot: library, linkType: 'auto', preserve: true, force: false, platform: process.platform, withDoc: false, gitignore: false,
    }) : [];
    if (plan) {
      for (const a of plan.actions) lines.push(describeAction(a, home, library, this.primary(), label));
      for (const n of plan.notes) lines.push({ tone: 'note', text: `${target}: ${humanNote(n, label)}` });
      for (const c of plan.conflicts) conflicts.push(`${target}: ${humanConflict(c, false, true)}`);
      if (!setName) lines.push({ tone: 'warn', text: `Every session of ${TOOL_NAMES[target] || target} will carry the whole library, every description of it, and most will not fit. A set holds fewer.` });
      if (!lines.some(l => l.tone !== 'note' && l.tone !== 'warn')) lines.push({ tone: 'note', text: 'Already wired. Nothing to change.' });
    }
    return { title: `Wire ${TOOL_NAMES[target] || target} in your home folder`, lines, conflicts, ok: conflicts.length === 0, args: { target, set: setName },
      // apply() re-plans through describe(); applyPlan re-checks every precondition.
      run: () => {
        if (plan && plan.conflicts.length === 0) applyPlan(plan);
        const hint = RELOAD[target];
        return { lines: [...lines, ...(hint ? [{ tone: 'note', text: 'To use them in a session that is already open:' }, { tone: 'note', text: hint }] : [])] };
      } };
  }

  // ─── tidy ──────────────────────────────────────────────────────────────────
  /**
   * Tidy one agent's skills folders across the worktrees of a project's repository. Only `projectId` and `target` are
   * read: edited skills are never included, and a plan sent with the request is ignored. Preview and apply each plan
   * afresh from the disk; apply hands that fresh plan to the core.
   */
  tidy_apply(args) {
    const p = this.project(str(args.projectId, 'Project', { max: 64 }));
    const target = str(args.target, 'Agent', { max: 32 });
    if (!TARGETS[target]) throw bad(`Choose an agent: ${Object.keys(TARGETS).join(', ')}.`);
    const title = `Tidy the worktrees of ${p.name}`;
    const planNow = () => planTidy({ paths: this.paths, env: this.env, projectRoot: p.path, git: this.git, targetSelector: target, includeEdited: false });
    let plan;
    try { plan = planNow(); }
    catch (e) {
      // Not a repository with other worktrees, or no user-level folder to read the skills from: a reason, not a failure.
      if (e instanceof AgentforgeError) return { title, lines: [], conflicts: [e.code === TIDY_NO_USER_LEVEL ? `${HOME_NOT_MANAGED} Wire ${TOOL_NAMES[target] || target} in your home folder first.` : e.message], ok: false, args: { projectId: p.id, target }, run: () => {} };
      throw e;
    }
    const lines = [], conflicts = [];
    const tidied = this.paths.tidiedDir;
    const withItems = (op) => plan.rows.map(r => ({ row: r, items: r.items.filter(i => i.op === op) })).filter(x => x.items.length);

    const links = withItems(TIDY_OP.REMOVE_LINK).map(x => path.basename(x.row.path));
    if (links.length) {
      lines.push({ tone: 'remove', text: `Unlink the ${target} skills folder in ${plural(links.length, 'worktree')}${spelled(links)}` });
      lines.push({ tone: 'note', text: 'Only the link goes. The folder it points to is not touched.' });
    }
    const moves = withItems(TIDY_OP.MOVE).flatMap(x => x.items);
    if (moves.length) {
      const names = [...new Set(moves.flatMap(i => i.names))].sort();
      const whys = [...new Set(moves.map(i => i.why))];
      lines.push({ tone: 'change', text: `Move ${plural(plan.totals.moved, 'skill folder')} out of the worktrees into ${tidied} (${whys.join('; ')})${spelled(names)}` });
    }
    const leaves = new Map();
    for (const item of withItems(TIDY_OP.LEAVE).flatMap(x => x.items)) leaves.set(item.reason, [...(leaves.get(item.reason) || []), ...item.names]);
    for (const [reason, names] of leaves) lines.push({ tone: 'note', text: `Leave ${plural(names.length, 'entry', 'entries')} alone, ${reason}${spelled([...new Set(names)].sort())}` });
    for (const r of plan.rows) if (r.note) lines.push({ tone: 'note', text: `${path.basename(r.path)}: ${r.note}` });

    const empty = !links.length && !moves.length;
    if (empty) lines.unshift({ tone: 'note', text: 'There is nothing to tidy: no worktree has a skills folder that agentforge can prove is its own. Applying changes nothing and records nothing.' });
    else {
      const user = Object.values(plan.userLevel).find(u => u.ok);
      if (user) lines.push({ tone: 'note', text: `The skills still come from ${user.folder} (a ${user.kind}), which every project of this agent reads.` });
      lines.push({ tone: 'note', text: `Nothing is deleted. Undo puts every link and folder back exactly, from the record kept in ${tidied}.` });
      const [from, to] = [driveOf(p.path), driveOf(tidied)];
      if (moves.length && from && to && from !== to) lines.push({ tone: 'warn', text: `${p.path} is on drive ${from}: and ${tidied} is on drive ${to}:, so the moves copy across drives and take longer.` });
    }

    return { title, lines, conflicts, ok: conflicts.length === 0, args: { projectId: p.id, target },
      run: () => {
        contained(this.paths.homedir, tidied);
        const fresh = planNow();
        // An empty tidy writes no manifest, so it can never become `last` and hide a real one from undo.
        if (!fresh.totals.removeLinks && !fresh.totals.moved) return { lines: [{ tone: 'note', text: 'There is nothing to tidy. Nothing was changed or recorded.' }] };
        const done = applyTidy({ paths: this.paths, plan: fresh });
        return { lines: [
          { tone: 'change', text: `Tidied ${plural(fresh.totals.removeLinks, 'link')} and ${plural(fresh.totals.moved, 'skill folder')}` },
          { tone: 'note', text: `Undo with the tidy ${done.id}.` },
        ] };
      } };
  }

  /**
   * Put back what a tidy took. The preview reads the record in paths.tidiedDir itself; it never calls the core's undo.
   * `last` is the last folder, in sort order, that holds a manifest. Only `id` is read, and `last` stays `last` in the
   * args: the preview says which tidy it means now, but apply resolves it again.
   */
  tidy_undo(args) {
    const id = args.id === undefined || args.id === null || args.id === '' ? 'last' : str(args.id, 'Tidy', { max: 128 });
    const dir = this.paths.tidiedDir;
    contained(this.paths.homedir, dir);
    const title = id === 'last' ? 'Undo the last tidy' : `Undo the tidy ${id}`;
    const stop = (conflict) => ({ title, lines: [], conflicts: [conflict], ok: false, args: { id }, run: () => {} });
    let name = id;
    if (id === 'last') {
      const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter(d => fs.existsSync(path.join(dir, d, TIDY_MANIFEST))).sort() : [];
      if (!all.length) return stop('There is no tidy to undo.');
      name = all[all.length - 1];
    }
    if (/[\\/]/.test(name) || name === '..' || name === '.') return stop(`"${name}" is not a tidy id.`);
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, name, TIDY_MANIFEST), 'utf8')); } catch { return stop(`There is no tidy called "${name}".`); }
    if (manifest.status === 'undone') return stop(`Tidy ${manifest.id || name} was already undone.`);
    const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
    const links = entries.filter(e => e.type === 'link').length;
    const lines = [
      ...(id === 'last' ? [{ tone: 'note', text: `The last tidy is ${manifest.id || name}. Applying undoes whichever tidy is the last one at that moment.` }] : []),
      { tone: 'change', text: `Put back ${plural(links, 'link')} and ${plural(entries.length - links, 'skill folder')} that the tidy of ${manifest.repository || 'a repository'} took${manifest.at ? ` on ${manifest.at}` : ''}` },
      { tone: 'note', text: 'Nothing is overwritten. If something is in a place now, the undo is refused and nothing changes.' },
    ];
    return { title, lines, conflicts: [], ok: true, args: { id },
      // `last` stays `last`: the core resolves it again when this runs.
      run: () => {
        try {
          const done = undoTidy({ paths: this.paths, id });
          return { lines: [{ tone: 'change', text: `Put back ${plural(done.restored, 'thing')} from the tidy ${done.id}` }] };
        } catch (e) {
          // The core says nothing was changed and keeps the places that are taken in details; the person needs to see them.
          if (e instanceof AgentforgeError && e.exitCode === 3 && Array.isArray(e.details) && e.details.length) {
            throw refused(e.code, `${e.message} ${list(e.details.map(d => `${d.path}: ${d.reason}`), 3)}`);
          }
          throw e;
        }
      } };
  }
}

const TOOL_NAMES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', cursor: 'Cursor', antigravity: 'Antigravity' };

/** What makes an already-open session notice new skills. Claude Code's is documented and was exercised; the rest are from each tool's documentation. */
const RELOAD = {
  claude: 'Claude Code: run /reload-skills',
  codex: 'Codex: picked up automatically; restart it if a skill is missing',
  gemini: 'Gemini CLI: run /skills reload',
  cursor: 'Cursor: start a new chat if a skill is missing',
  generic: 'Tools reading .agents/skills: Codex picks it up; Gemini CLI needs /skills reload',
  antigravity: 'Antigravity: start a new session',
};

function rel(projectRoot, p) { const r = path.relative(projectRoot, p); return r && !r.startsWith('..') ? r.split(path.sep).join('/') : p; }
function where(target, library, vault, label = 'the library') {
  if (samePath(target, library)) return label;
  if (vault && samePath(target, vault)) return 'your vault';
  return target;
}
function describeAction(a, root, library, vault, label = 'the library') {
  const d = rel(root, a.destination);
  switch (a.kind) {
    case 'write-file': return { tone: 'add', text: `Write ${d}` };
    case 'mkdir': return { tone: 'add', text: `Create the folder ${d}` };
    case 'create-link': return { tone: 'add', text: `Link ${d} to ${where(a.source, library, vault, label)}` };
    case 'copy-directory': return { tone: 'add', text: `Copy ${where(a.source, library, vault, label)} into ${d}` };
    case 'refresh-copy': return { tone: 'change', text: `Refresh the copy in ${d} from ${where(a.source, library, vault, label)}. Skills you added there are kept.` };
    case 'copy-entries': return { tone: 'add', text: `Copy ${plural(a.entries.length, 'missing skill')} into ${d}, keeping the ${a.kept} already there` };
    case 'remove-link': return { tone: 'remove', text: `Unlink ${d} from ${a.expectedTarget}. That folder is not touched.` };
    case 'remove-directory': return { tone: 'remove', text: `Delete the folder ${d}` };
    case 'append-gitignore': return { tone: 'add', text: `Add ${a.lines.join(', ')} to ${d}` };
    default: return { tone: 'note', text: `${a.kind} ${d}` };
  }
}
function humanNote(n, label = 'the library') {
  return n.replace(/ — skipping \(use --force to overwrite\)/, ' is kept as it is')
    .replace(/already links to .*/, `already linked to ${label}`)
    .replace(/: preserved (\d+) existing entries; nothing to merge/, ' keeps its $1 skills; nothing missing')
    .replace(/planned for an earlier target/, 'is written once for both agents')
    .replace(/is shared with (\w+) and planned there/, 'is the same folder as $1; set up once')
    .replace(/: copy is up to date/, ' is a copy and is up to date');
}
function humanConflict(c, repoint, home = false) {
  const r = c.reason || String(c);
  if (/another source|broken link/.test(r)) {
    if (home) return `${rel('', c.path)} points somewhere else. This step left the home folder as it is.`;
    return repoint ? r : `${rel('', c.path)} points somewhere else. Use Repoint to link it to the library instead.`;
  }
  if (/a file is in the way/.test(r)) return `${c.path} is a file. Move it aside first.`;
  return r;
}
function titleFor(change) { return change && typeof change.kind === 'string' ? change.kind : 'Change'; }
function message(e) {
  if (e instanceof ReadError || e instanceof AgentforgeError) return e.message;
  return 'The change could not be made. Check the dashboard console.';
}

module.exports = { WriteService, KINDS };
