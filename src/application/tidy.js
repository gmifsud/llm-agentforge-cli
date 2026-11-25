'use strict';
/**
 * Tidy the skills folders of a repository's worktrees, once the agent has a user-level folder that provides the skills.
 *
 * Why: an agent lists a skill once for every skills folder it finds, so a repository with many wired worktrees shows
 * one skill many times. When the same skills come from a folder every project reads (`link --user`), the per-project
 * wiring is redundant.
 *
 * Rules, and the reason for each:
 *  - Nothing happens for an agent whose user-level folder agentforge does not manage: removing the project wiring would
 *    leave the agent with no skills at all.
 *  - Nothing is deleted. A link is removed (the link only, never its target). Anything else that leaves a project is
 *    MOVED to ~/.agentforge/tidied/<id>/, with a manifest written first, so `tidy --undo` puts it all back exactly.
 *  - Only what agentforge can prove is its own goes: a link to the library, a set or the vault; entries an ownership
 *    marker records; and, in a folder with no marker, entries that match the library byte for byte. An entry the owner
 *    edited goes only with includeEdited. The owner's own skills and every other file always stay, each reported with why.
 *  - Planning reads only. Writing goes through src/deployment/apply.js, the only code that changes a project.
 */
const fs = require('node:fs');
const path = require('node:path');
const { resolveTargets } = require('../domain/targets');
const { usage, refused } = require('../domain/errors');
const { nameKey } = require('../domain/kept');
const { inspectDestination, samePath, IS_WIN } = require('../infra/fs-inspect');
const { loadConfig, atomicWrite } = require('../infra/paths');
const { digestSkill } = require('../discovery/skill-digest');
const { MARKER, readMarker } = require('../deployment/copy-state');
const { applyPlan } = require('../deployment/apply');
const { computeLibrary } = require('./sync');
const { readsOf } = require('./sets');
const { wiringFacts } = require('./wiring');

const OP = Object.freeze({ REMOVE_LINK: 'remove-link', MOVE: 'move', LEAVE: 'leave' });
const WHY = Object.freeze({
  EDITED: 'edited since it was copied, so it may be yours',
  YOURS: 'not a library skill, so it is yours',
  DOT_LINK: 'its folder is a link to another folder, so what is inside belongs to that one',
  BROKEN: 'a broken link',
  ELSEWHERE: 'a link to somewhere agentforge does not manage',
  FILE: 'a file is in the way',
});
const MANIFEST = 'manifest.json';
const STATUS = Object.freeze({ APPLYING: 'applying', APPLIED: 'applied', UNDONE: 'undone' });

const isDirectory = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const safeCount = (dir) => { try { return fs.readdirSync(dir).length; } catch { return 0; } };

/** Does `tgt`'s user-level folder (for example ~/.agents/skills) come from agentforge? { ok, kind, skills } or { ok: false, reason }. */
function userLevelState(paths, tgt) {
  const folder = path.join(paths.homedir, tgt.dir, 'skills');
  const st = inspectDestination(folder);
  if (st.kind === 'link' && !st.broken) {
    const reads = readsOf(paths, st.resolvedTarget).kind;
    if (reads === 'library' || reads === 'set') return { ok: true, kind: `link to the ${reads}`, folder, skills: safeCount(st.resolvedTarget) };
    return { ok: false, reason: `${folder} is a link to somewhere agentforge does not manage` };
  }
  if (st.kind === 'directory') {
    const marker = readMarker(path.join(paths.homedir, tgt.dir));
    if (marker) return { ok: true, kind: 'copy agentforge made', folder, skills: marker.names.length };
    return { ok: false, reason: `${folder} is a folder agentforge does not manage` };
  }
  return { ok: false, reason: `${folder} is not set up` };
}

/**
 * What a tidy would do. Throws usage when the project is not in a repository with other worktrees, and refuses (exit 3)
 * when no requested agent has a user-level folder agentforge manages.
 * Returns { applied: false, repository, userLevel, rows: [{ path, branch, main, current, gone, items }], totals }.
 * An item is { op, target, folder, ... }: remove-link { linkTarget, expectedTarget }, move { names, markerFile, why }, leave { reason, names }.
 */
function planTidy({ paths, env, projectRoot, git, targetSelector, includeEdited = false }) {
  const listed = git.worktrees(projectRoot);
  if (!listed || listed.length < 2) throw usage(`${projectRoot} is not in a git repository with other worktrees: nothing to tidy.`);
  const requested = resolveTargets(targetSelector || 'all');

  const userLevel = {};
  for (const tgt of requested) userLevel[tgt.id] = userLevelState(paths, tgt);
  const eligible = [];
  const seenDirs = new Set();
  for (const tgt of requested) if (userLevel[tgt.id].ok && !seenDirs.has(tgt.dir)) { seenDirs.add(tgt.dir); eligible.push(tgt); }
  if (!eligible.length) {
    const how = requested.map((t) => `  agentforge link --user --target ${t.id} --set NAME   (${userLevel[t.id].reason})`).join('\n');
    throw refused('TIDY_NO_USER_LEVEL', `Tidying removes the per-project folders, so the skills must come from somewhere else first. Set up the folder every project reads, with a set:\n${how}`);
  }

  const config = loadConfig(paths);
  const { view } = computeLibrary({ paths, env });
  const library = new Map(view.entries.map((e) => [nameKey(e.name), e.absolutePath]));
  const facts = wiringFacts({ paths, env, config });
  const digests = new Map();
  const digestOf = (dir) => {
    if (!digests.has(dir)) { let d = null; try { d = digestSkill(dir).digest; } catch { /* unreadable: never treated as identical */ } digests.set(dir, d); }
    return digests.get(dir);
  };

  const rows = listed.map((wt) => {
    const gone = wt.prunable || !isDirectory(wt.path);
    const row = { path: wt.path, branch: wt.branch, main: wt.main, current: samePath(wt.path, projectRoot), gone, items: [] };
    if (gone) return row;
    // The user-level folder is under the home folder: a worktree that is the home folder would have it tidied away.
    if (samePath(wt.path, paths.homedir)) return { ...row, note: 'this is your home folder, where the user-level skills live' };
    for (const tgt of eligible) row.items.push(...planFolder({ wt, tgt, paths, facts, library, digestOf, includeEdited }));
    return row;
  });

  const all = rows.flatMap((r) => r.items);
  const totals = {
    removeLinks: all.filter((i) => i.op === OP.REMOVE_LINK).length,
    moved: all.filter((i) => i.op === OP.MOVE).reduce((n, i) => n + i.names.length, 0),
    left: all.filter((i) => i.op === OP.LEAVE).reduce((n, i) => n + i.names.length, 0),
  };
  return { applied: false, repository: listed[0].path, userLevel, rows, totals };
}

/** The items for one agent's folder in one worktree. */
function planFolder({ wt, tgt, paths, facts, library, digestOf, includeEdited }) {
  const dotDir = path.join(wt.path, tgt.dir);
  const folder = path.join(dotDir, 'skills');
  const st = inspectDestination(folder);
  const leave = (reason, names) => ({ op: OP.LEAVE, target: tgt.id, folder, reason, names });

  // A dot folder that is itself a link belongs to wherever it points: several worktrees would plan the same entries.
  if (inspectDestination(dotDir).kind === 'link') return [leave(WHY.DOT_LINK, [path.basename(dotDir)])];
  if (st.kind === 'missing') return [];
  if (st.kind === 'file') return [leave(WHY.FILE, [path.basename(folder)])];
  if (st.kind === 'link') {
    if (st.broken) return [leave(WHY.BROKEN, [path.basename(folder)])];
    const reads = readsOf(paths, st.resolvedTarget).kind;
    const ours = reads === 'library' || reads === 'set' || Boolean(facts.primaryRoot && samePath(st.resolvedTarget, facts.primaryRoot));
    if (!ours) return [leave(WHY.ELSEWHERE, [path.basename(folder)])];
    return [{ op: OP.REMOVE_LINK, target: tgt.id, folder, linkTarget: st.resolvedTarget, expectedTarget: st.target }];
  }

  const marker = readMarker(dotDir);
  const owned = marker ? new Set(marker.names) : null;
  const moves = [], edited = [], yours = [];
  for (const entry of [...st.entries].sort()) {
    const dir = path.join(folder, entry);
    if (owned) { (owned.has(entry) ? moves : yours).push(entry); continue; }
    const libraryDir = library.get(nameKey(entry));
    if (!libraryDir || !fs.existsSync(path.join(dir, 'SKILL.md'))) { yours.push(entry); continue; }
    const same = digestOf(dir) !== null && digestOf(dir) === digestOf(libraryDir);
    if (same || includeEdited) moves.push(entry); else edited.push(entry);
  }
  const items = [];
  if (moves.length) {
    const why = owned ? 'recorded as copied by agentforge' : includeEdited ? 'a library skill (edited ones included)' : 'identical to the library';
    items.push({ op: OP.MOVE, target: tgt.id, folder, names: moves, markerFile: marker ? path.join(dotDir, MARKER) : null, why });
  }
  if (edited.length) items.push(leave(WHY.EDITED, edited));
  if (yours.length) items.push(leave(WHY.YOURS, yours));
  return items;
}

/** The manifest id for a new run: a timestamp, made unique if two runs land in the same millisecond. */
function newId(tidiedDir) {
  const base = new Date().toISOString().replace(/[:.]/g, '-');
  for (let n = 0; ; n++) { const id = n ? `${base}-${n}` : base; if (!fs.existsSync(path.join(tidiedDir, id))) return id; }
}

const writeManifest = (dir, manifest) => atomicWrite(path.join(dir, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
const linkType = () => (IS_WIN ? 'junction' : 'symlink');

/** Carry out a plan. The manifest is written first, so a run that stops half way can still be undone. Returns { id, dir }. */
function applyTidy({ paths, plan }) {
  const id = newId(paths.tidiedDir);
  const dir = path.join(paths.tidiedDir, id);
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  let n = 0;
  const entries = [], actions = [];
  const moveTo = (from, within) => { const to = path.join(dir, 'files', String(++n)); actions.push({ kind: 'move', destination: from, to }); entries.push({ type: 'moved', from, to, within }); };
  for (const row of plan.rows) {
    for (const item of row.items) {
      // `within` lists the folders that must still be real folders (not links) for an entry to be put back there.
      const dotDir = path.dirname(item.folder);
      if (item.op === OP.REMOVE_LINK) {
        actions.push({ kind: 'remove-link', destination: item.folder, expectedTarget: item.expectedTarget });
        entries.push({ type: 'link', destination: item.folder, source: item.linkTarget, within: [dotDir] });
      } else if (item.op === OP.MOVE) {
        for (const name of item.names) moveTo(path.join(item.folder, name), [item.folder, dotDir]);
        if (item.markerFile && fs.existsSync(item.markerFile)) moveTo(item.markerFile, [dotDir]);
      }
    }
  }
  const manifest = { id, at: new Date().toISOString(), status: STATUS.APPLYING, repository: plan.repository, entries };
  writeManifest(dir, manifest);
  applyPlan({ target: 'tidy', actions, conflicts: [], notes: [] });
  writeManifest(dir, { ...manifest, status: STATUS.APPLIED });
  return { id, dir };
}

/** The newest tidy that is recorded, or the one named. */
function findManifest(paths, id) {
  let name = id;
  if (!id || id === 'last') {
    const all = fs.existsSync(paths.tidiedDir) ? fs.readdirSync(paths.tidiedDir).filter((d) => fs.existsSync(path.join(paths.tidiedDir, d, MANIFEST))).sort() : [];
    if (!all.length) throw refused('TIDY_NONE', 'There is no tidy to undo.');
    name = all[all.length - 1];
  }
  if (/[\\/]/.test(name) || name === '..' || name === '.') throw usage(`"${name}" is not a tidy id`);
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(paths.tidiedDir, name, MANIFEST), 'utf8')); } catch { throw refused('TIDY_NONE', `There is no tidy called "${name}".`); }
  return { dir: path.join(paths.tidiedDir, name), manifest };
}

/** Is the link a tidy removed already back, pointing where it did? */
function isLinkBack(entry) {
  const now = inspectDestination(entry.destination);
  return now.kind === 'link' && !now.broken && samePath(now.resolvedTarget, entry.source);
}

/** Put back what a tidy took, newest change first. Refuses (nothing changed) when a place it would restore is taken. */
function undoTidy({ paths, id }) {
  const { dir, manifest } = findManifest(paths, id);
  if (manifest.status === STATUS.UNDONE) throw refused('TIDY_ALREADY_UNDONE', `Tidy ${manifest.id} was already undone.`);
  const actions = [], conflicts = [];
  for (const e of [...manifest.entries].reverse()) {
    // Never put anything back through a link: a folder that is a link now leads somewhere else (a library, a vault).
    const where = e.type === 'link' ? e.destination : e.from;
    const crooked = (e.within || []).find((d) => inspectDestination(d).kind !== 'directory');
    if (crooked && !(e.type === 'link' && isLinkBack(e)) && (e.type === 'link' || inspectDestination(e.to).kind !== 'missing')) {
      conflicts.push({ path: where, reason: `${crooked} is no longer an ordinary folder; not putting anything back through it` });
      continue;
    }
    if (e.type === 'link') {
      const here = inspectDestination(e.destination);
      if (here.kind === 'missing') actions.push({ kind: 'create-link', destination: e.destination, source: e.source, linkType: linkType() });
      else if (!isLinkBack(e)) conflicts.push({ path: e.destination, reason: 'something is there now; not replacing it with the old link' });
      // else the same link is already back (an earlier undo got this far): nothing to do
    } else if (inspectDestination(e.to).kind !== 'missing') {
      if (inspectDestination(e.from).kind === 'missing') actions.push({ kind: 'move', destination: e.to, to: e.from });
      else conflicts.push({ path: e.from, reason: 'something is there now; not overwriting it with the moved entry' });
    }
  }
  if (conflicts.length) throw refused('TIDY_UNDO_CONFLICT', `Tidy ${manifest.id} cannot be undone yet; nothing was changed.`, conflicts);
  applyPlan({ target: 'tidy', actions, conflicts: [], notes: [] });
  writeManifest(dir, { ...manifest, status: STATUS.UNDONE, undoneAt: new Date().toISOString() });
  return { id: manifest.id, restored: actions.length };
}

module.exports = { planTidy, applyTidy, undoTidy, OP, WHY };
