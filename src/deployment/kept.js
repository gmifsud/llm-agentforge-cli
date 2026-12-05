'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { inspectDestination } = require('../infra/fs-inspect');
const { rewriteFrontmatter } = require('../discovery/skill-lint');
const { refused, failure } = require('../domain/errors');

const MARKER = '.agentforge-kept';

/** The folders agentforge recorded in the marker, or null when the marker is missing or unreadable. */
function readMarker(dir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, MARKER), 'utf8'));
    return Array.isArray(parsed.folders) && parsed.folders.every((f) => typeof f === 'string') ? parsed.folders : null;
  } catch { return null; }
}

/**
 * Read-only check that `keptDir` holds only what agentforge put there: nothing, or exactly the
 * folders its marker lists (plus the marker). Anything else belongs to the user and is never replaced.
 */
function assertOurs(dir, current) {
  if (current.kind === 'missing') return;
  if (current.kind !== 'directory') throw refused('KEPT_SHAPE', `${dir} is a ${current.kind}, expected a folder of kept copies; refusing to replace it`);
  const marked = readMarker(dir);
  if (marked === null && current.entries.length === 0) return;
  if (marked === null) throw refused('KEPT_SHAPE', `${dir} has contents agentforge did not make (no ${MARKER} file); move them out by hand before rebuilding.`);
  const allowed = new Set([...marked, MARKER]);
  for (const name of current.entries) {
    if (!allowed.has(name)) throw refused('KEPT_SHAPE', `${path.join(dir, name)} is not a kept copy agentforge made; move it out by hand before rebuilding.`);
  }
}

/** True while a process with this id exists. EPERM means it exists but belongs to someone else. */
function processRunning(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/**
 * Remove the .old-<pid> and .staging-<pid> folders earlier runs left beside `keptDir`. Each CLI run has a new pid,
 * so it would never find them by its own name. A folder is removed only when its process has gone (or is this one,
 * which builds one thing at a time) and assertOurs accepts it. Returns the leftovers of other runs that stay.
 */
function sweepLeftovers(keptDir, isRunning) {
  const parent = path.dirname(keptDir);
  const pattern = new RegExp(`^${path.basename(keptDir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?:old|staging)-(\\d+)$`);
  const stale = [];
  for (const entry of fs.readdirSync(parent)) {
    const match = pattern.exec(entry);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid !== process.pid && isRunning(pid)) continue;
    const dir = path.join(parent, entry);
    const found = inspectDestination(dir);
    let ours = found.kind === 'directory';
    if (ours) { try { assertOurs(dir, found); } catch { ours = false; } }
    if (ours) {
      try { fs.rmSync(dir, { recursive: true, force: true }); continue; } catch { /* still in use: reported below */ }
    }
    // This process's own names are checked again by the caller, which refuses rather than build over them.
    if (pid !== process.pid) stale.push(dir);
  }
  return stale;
}

/** True when `target` resolves to a place inside `root` (both real paths). Unresolvable targets are outside. */
function resolvesInside(target, root) {
  let real;
  try { real = fs.realpathSync.native(target); } catch { return false; }
  const rel = path.relative(root, real);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Copy one original, never following links; links leading outside the original are dropped and listed. */
function copyOriginal({ name, originalPath: from, description }, to, droppedLinks) {
  // Copy from the real folder, so an original that is itself a link never makes the copy a link into it.
  const root = fs.realpathSync.native(from);
  fs.cpSync(root, to, {
    recursive: true,
    dereference: false,
    verbatimSymlinks: true,
    filter: (src) => {
      if (!fs.lstatSync(src).isSymbolicLink() || resolvesInside(src, root)) return true;
      droppedLinks.push({ name, path: path.relative(root, src) });
      return false;
    },
  });
  if (!fs.lstatSync(to).isDirectory()) throw refused('KEPT_SHAPE', `${to} was copied as a link, not a folder; refusing to write through it.`);
  const skillFile = path.join(to, 'SKILL.md');
  const text = fs.readFileSync(skillFile, 'utf8');
  // A SKILL.md that is a link is replaced by a plain file, so the rewrite can never land in the original.
  if (fs.lstatSync(skillFile).isSymbolicLink()) fs.unlinkSync(skillFile);
  fs.writeFileSync(skillFile, rewriteFrontmatter(text, { name, description }));
}

/**
 * Regenerate every kept copy as a real folder under `keptDir`, from the originals as they are now.
 * Built in kept.staging-<pid> and swapped in whole; the previous folder is restored if the swap fails.
 * Refuses (KEPT_SHAPE) rather than touch anything agentforge did not make.
 * Returns { built: names, droppedLinks: [{ name, path }], leftover? }: `leftover` is the previous folder when it could
 * not be removed after a successful swap. The new copies are live by then, so that never fails the build.
 * `stale` lists folders earlier runs left behind that the sweep could not remove; they never fail the build either.
 */
function materializeKept(keptDir, kept, { isRunning = processRunning } = {}) {
  const parent = path.dirname(keptDir);
  fs.mkdirSync(parent, { recursive: true });
  const staging = `${keptDir}.staging-${process.pid}`;
  const old = `${keptDir}.old-${process.pid}`;

  const stale = sweepLeftovers(keptDir, isRunning);
  // The sweep removes this process's own leftovers when agentforge made them; anything still here is not ours to replace.
  if (inspectDestination(old).kind !== 'missing') {
    throw refused('KEPT_BACKUP', `${old} already exists and agentforge did not make it, or it is in use. Recover or move this previous folder before rebuilding; it will not be overwritten.`);
  }
  const current = inspectDestination(keptDir);
  assertOurs(keptDir, current);
  if (inspectDestination(staging).kind !== 'missing') {
    throw refused('KEPT_SHAPE', `${staging} already exists and agentforge did not make it, or it is in use; move it out by hand.`);
  }
  const extra = stale.length ? { stale } : {};

  const droppedLinks = [];
  const built = [];
  fs.mkdirSync(staging);
  try {
    for (const k of kept) {
      copyOriginal(k, path.join(staging, k.name), droppedLinks);
      built.push(k.name);
    }
    fs.writeFileSync(path.join(staging, MARKER), `${JSON.stringify({ folders: built })}\n`);
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }

  // A locked live folder (EBUSY/EPERM on Windows) fails here; nothing has moved yet, so only staging needs removing.
  if (current.kind === 'directory') {
    try { fs.renameSync(keptDir, old); }
    catch (err) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw err;
    }
  }
  try {
    fs.renameSync(staging, keptDir);
  } catch (err) {
    if (current.kind === 'directory') {
      try { fs.renameSync(old, keptDir); }
      catch (recovery) {
        throw failure('KEPT_RECOVERY_FAILED', `Kept copies promotion failed (${err.message}) and restoring the previous folder failed (${recovery.message}). Previous folder: ${old}. Staged replacement: ${staging}. Recover these before rebuilding.`);
      }
    }
    fs.rmSync(staging, { recursive: true, force: true });
    throw err;
  }
  if (current.kind === 'directory') {
    try { fs.rmSync(old, { recursive: true, force: true }); }
    catch { return { built, droppedLinks, leftover: old, ...extra }; }
  }
  return { built, droppedLinks, ...extra };
}

module.exports = { materializeKept, KEPT_MARKER: MARKER };
