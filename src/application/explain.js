'use strict';
/**
 * Why a skill does or does not reach an agent in a project. Read-only and deterministic; it never asks a model.
 *
 * It walks the chain a skill takes, in order, and stops at the first step that loses it:
 *   source    some registered source (or the vault) has a folder with that name
 *   merge     the library kept it: not rejected, not a clash loser the owner wanted, not a kept copy that cannot be built
 *   set       if the agent reads a set, the set includes it
 *   delivery  the agent's skills folder really holds it (ground truth is the file, as the tool sees it)
 *   rules     its SKILL.md meets the rules of this tool (Codex, Gemini and Cursor need frontmatter; Claude Code does not)
 *   shadow   no personal skill of the same name takes precedence
 *   listing   its description is likely to fit the tool's listing
 * A step is 'ok', 'degraded' (reaches the agent, with a caveat), 'lost' (does not reach it) or 'skipped'.
 * Returns data only; src/cli/main.js prints it. The same wiring rules as `doctor` explain the delivery step.
 */
const fs = require('node:fs');
const path = require('node:path');
const { resolveTargets } = require('../domain/targets');
const { usage } = require('../domain/errors');
const { nameKey } = require('../domain/kept');
const { resolveSet } = require('../domain/sets');
const { WIRING, MARK } = require('../domain/wiring');
const { resolveDeployRoot, resolvePrimarySource } = require('../infra/paths');
const { findShadows, personalLevels, lintSkill } = require('../discovery/skill-lint');
const { describeListing } = require('../discovery/listing-budget');
const { digestSkill } = require('../discovery/skill-digest');
const { computeLibrary } = require('./sync');
const { inspectProject } = require('./project');
const { describeWirings } = require('./wiring');
const { loadSets, describeEntries } = require('./sets');
const { lintFolder } = require('./health');
const { DEFAULT_TOOL } = require('./verify');

const STEP = Object.freeze({ SOURCE: 'source', MERGE: 'merge', SET: 'set', DELIVERY: 'delivery', RULES: 'rules', SHADOW: 'shadow', LISTING: 'listing' });
const STATUS = Object.freeze({ OK: 'ok', DEGRADED: 'degraded', LOST: 'lost', SKIPPED: 'skipped' });
const ORDER = Object.freeze(Object.values(STEP));

const WHY_NOT_BUILT = Object.freeze({
  taken: 'its name is already used by another skill',
  'is-main': 'its original is now the copy in use, so a kept copy would only duplicate it',
  missing: 'its original is no longer in the source',
});
const BY_WORDS = Object.freeze({ choice: 'by your choice', order: 'by source order', default: 'by the default order' });

const attempt = (fn) => { try { return fn(); } catch { return null; } };
const list = (names) => names.join(', ');

/**
 * `target` is one agent id. `skill` is a folder name as it appears in a library. Throws a usage error for a missing
 * skill or for more than one agent; every other outcome is data.
 */
function explainSkill({ paths, env, projectRoot, target, skill }) {
  if (!skill) throw usage('usage: agentforge explain <skill> [--path P] [--target T] [--json]');
  const targets = resolveTargets(target);
  if (targets.length !== 1) throw usage('explain looks at one agent at a time; name it with --target (for example --target codex)');
  const tgt = targets[0];

  const library = computeLibrary({ paths, env });
  const { config, view } = library;
  const deploy = resolveDeployRoot({ env, paths, config });
  const report = inspectProject({ projectRoot, vaultRoot: deploy.root });
  const row = report.targets.find((t) => t.id === tgt.id);
  const primaryRoot = attempt(() => resolvePrimarySource({ env, paths, config }));
  const wiring = describeWirings({ report, paths, primaryRoot, libraryRoot: deploy.root, registered: library.registry.repositories.length > 0 })[tgt.id];
  const folder = path.join(report.projectRoot, tgt.dir, 'skills');
  const key = nameKey(skill);
  const entry = view.entries.find((e) => nameKey(e.name) === key);
  // The folder is named as the library names it, which may differ in case from what was typed.
  const folderName = entry ? entry.name : skill;

  const steps = [];
  let lostAt = null;
  const record = (id, status, summary, fix = null) => {
    steps.push({ id, status, summary, fix });
    if (status === STATUS.LOST && !lostAt) lostAt = id;
  };

  // ── source and merge ──
  if (entry) {
    const holders = (view.clashes.find((c) => nameKey(c.name) === key) || { candidates: [{ source: entry.source }] }).candidates.map((c) => c.source);
    record(STEP.SOURCE, STATUS.OK, entry.kept ? `a kept copy of ${entry.kept.from.skill} from ${entry.kept.from.source}` : `held by ${list(holders)}`);
    record(STEP.MERGE, ...mergeStep(view, entry, key));
  } else {
    const rule = [...view.keptBlocked.map((k) => ({ ...k, why: WHY_NOT_BUILT[k.reason] })), ...view.keptMissing.map((k) => ({ ...k, why: WHY_NOT_BUILT.missing }))].find((k) => nameKey(k.name) === key);
    const needsNodus = (view.notAdapted || []).find((n) => nameKey(n.name) === key);
    if (rule) {
      record(STEP.SOURCE, STATUS.OK, `a kept copy named ${rule.name} is set up from ${rule.from.skill} in ${rule.from.source}`);
      record(STEP.MERGE, STATUS.LOST, `the kept copy is not in the library: ${rule.why}`);
    } else if (needsNodus) {
      record(STEP.SOURCE, STATUS.OK, `held by ${needsNodus.source}`);
      record(STEP.MERGE, STATUS.LOST, `not in the library: it needs ${list(needsNodus.needs)} from the Nodus app, so no agent could run it`);
    } else {
      const refused = view.rejected.filter((r) => r.path && nameKey(path.basename(r.path)) === key);
      record(STEP.SOURCE, STATUS.LOST, refused.length
        ? `found, but refused: ${list([...new Set(refused.map((r) => `${r.source}: ${r.reason}`))])}`
        : `no source holds a skill folder named "${skill}" (looked in: ${list(view.order)})`);
    }
  }

  // ── set ──
  const readsSet = wiring.kind === WIRING.SET_LINK;
  if (lostAt) record(STEP.SET, STATUS.SKIPPED, 'not checked');
  else if (!readsSet) record(STEP.SET, STATUS.SKIPPED, 'this agent reads the whole library, not a set');
  else record(STEP.SET, ...setStep({ paths, view, row, key, skill }));

  // ── delivery ──
  if (lostAt) record(STEP.DELIVERY, STATUS.SKIPPED, 'not checked');
  else record(STEP.DELIVERY, ...deliveryStep({ paths, projectRoot: report.projectRoot, folder, skill: folderName, entry, wiring, row, tgt }));

  // ── rules ──
  const tool = DEFAULT_TOOL[tgt.id];
  if (lostAt) record(STEP.RULES, STATUS.SKIPPED, 'not checked');
  else record(STEP.RULES, ...rulesStep({ folder, skill: folderName, tool, adapted: Boolean(entry && entry.adapted) }));

  // ── shadow ──
  const shadows = lostAt ? [] : findShadows([folderName], personalLevels(paths.homedir)).filter((s) => s.tool === tool);
  if (lostAt) record(STEP.SHADOW, STATUS.SKIPPED, 'not checked');
  else if (shadows.length) record(STEP.SHADOW, STATUS.DEGRADED, `your personal ${tool} skill at ${shadows[0].path} takes precedence over this one`);
  else record(STEP.SHADOW, STATUS.OK, 'no personal skill of the same name');

  // ── listing ──
  if (lostAt) record(STEP.LISTING, STATUS.SKIPPED, 'not checked');
  else record(STEP.LISTING, ...listingStep({ folder, skill: folderName, config }));

  // Every step is always present and in order; one that was never reached is skipped.
  const done = new Map(steps.map((s) => [s.id, s]));
  const all = ORDER.map((id) => done.get(id) || { id, status: STATUS.SKIPPED, summary: 'not checked', fix: null });
  const degraded = all.some((s) => s.status === STATUS.DEGRADED);
  const first = all.find((s) => s.status === (lostAt ? STATUS.LOST : STATUS.DEGRADED));
  const verdict = lostAt
    ? `${skill} is not available to ${tgt.id}: ${first.summary}`
    : `${skill} reaches ${tgt.id}${degraded ? `, with a caveat: ${first.summary}` : ''}`;
  return { skill, target: tgt.id, projectRoot: report.projectRoot, folder, wiring: { kind: wiring.kind, mark: wiring.mark }, steps: all, reaches: !lostAt, lostAt, degraded, verdict };
}

/** [status, summary] for a skill the library holds: a clash with a different copy is a caveat, not a loss. */
function mergeStep(view, entry, key) {
  if (entry.adapted) return [STATUS.OK, 'adapted: the source is in the Nodus layout, so the agent gets a copy with frontmatter built from skill.json'];
  if (entry.kept)return [STATUS.OK, `kept copy${entry.kept.stale ? ', written for an older version of its original' : ''}`];
  const clash = view.clashes.find((c) => nameKey(c.name) === key);
  const different = clash ? clash.candidates.filter((c) => !c.winner && !c.identical) : [];
  if (!different.length) return [STATUS.OK, clash ? 'every copy is the same' : 'the library holds it'];
  return [STATUS.DEGRADED, `${clash.candidates.length} sources have it; ${clash.winner} is used (${BY_WORDS[clash.by] || clash.by}); a different copy in ${list(different.map((c) => c.source))} is not`];
}

/** [status, summary] for an agent that reads a set. */
function setStep({ paths, view, row, key, skill }) {
  const name = path.basename(row.link.resolvedTarget || row.link.target);
  const set = attempt(() => loadSets(paths).sets[name]);
  if (!set) return [STATUS.LOST, `the agent reads the set "${name}", which does not exist`];
  const inSet = resolveSet(set, describeEntries(view.entries)).entries.some((e) => nameKey(e.name) === key);
  return inSet
    ? [STATUS.OK, `in the set "${name}"`]
    : [STATUS.LOST, `not in the set "${name}": no rule selects it. Add skill:${skill} to the set (agentforge set show ${name} lists its rules)`];
}

/** [status, summary, fix] for whether the agent's own folder holds the skill. */
function deliveryStep({ paths, projectRoot, folder, skill, entry, wiring, row, tgt }) {
  const there = path.join(folder, skill);
  if (fs.existsSync(path.join(there, 'SKILL.md'))) {
    if (row.link.kind === 'link') {
      // The files show through the link, but a tool that ignores links never looks through it.
      if (row.needsCopy) return [STATUS.LOST, `${tgt.dir}/skills is a link, and this tool does not follow links: it needs a copy`, wiring.fix];
      return [STATUS.OK, `in ${tgt.dir}/skills`];
    }
    // An adapted skill's copy differs from its source by design (the source has no frontmatter), so content cannot be compared.
    if (entry && !entry.adapted && !sameContent(there, entry.absolutePath)) return [STATUS.DEGRADED, `the folder holds its own version of ${skill}, not the library's`];
    if (wiring.kind === WIRING.COPY && wiring.mark === MARK.NOTICE) return [STATUS.DEGRADED, 'in the folder, but the copy is out of date with the library', wiring.fix];
    if (wiring.kind === WIRING.UNRELATED || wiring.kind === WIRING.PARTIAL) return [STATUS.DEGRADED, `in the folder, but ${tgt.dir}/skills is a plain folder that is not kept in step with the library`, wiring.fix];
    return [STATUS.OK, `in ${tgt.dir}/skills`];
  }
  const fix = wiring.fix;
  switch (wiring.kind) {
    case WIRING.ABSENT: return [STATUS.LOST, `the project has no ${tgt.dir}/skills folder`, ['link', '--path', projectRoot, '--target', tgt.id]];
    case WIRING.FILE: return [STATUS.LOST, `a file is in the way at ${tgt.dir}/skills`, null];
    case WIRING.BROKEN_LINK: return [STATUS.LOST, `the link at ${tgt.dir}/skills is broken`, fix];
    case WIRING.VAULT_LINK: return [STATUS.LOST, `the project is linked to the vault only, and ${skill} comes from ${entry.source}`, fix];
    case WIRING.OTHER_LINK: return [STATUS.LOST, `the link at ${tgt.dir}/skills points somewhere other than the library`, fix];
    case WIRING.COPY: return [STATUS.LOST, 'the copy in this folder was made before the library held this skill', fix];
    case WIRING.UNRELATED:
    case WIRING.PARTIAL: return [STATUS.LOST, `${tgt.dir}/skills is a folder agentforge does not manage, and the library's skills were not copied into it`, fix];
    case WIRING.SET_LINK: return [STATUS.LOST, 'the set was built before this skill was added to the library', ['set', 'build']];
    default:
      if (!fs.existsSync(path.join(paths.mergedSkills, skill, 'SKILL.md'))) return [STATUS.LOST, 'the library was built before this skill was added to a source', ['repo', 'sync', '--no-fetch']];
      return [STATUS.LOST, 'the library holds it and the link points at the library, but the folder does not show it', null];
  }
}

/** [status, summary] for the skill's own file, against the rules of this tool. An error means the tool will not load it. */
function rulesStep({ folder, skill, tool, adapted }) {
  const findings = lintSkill(path.join(folder, skill)).findings.filter((f) => f.tools.includes(tool));
  const error = findings.find((f) => f.severity === 'error');
  // An adapted skill whose copy has not been built yet still shows the source's missing frontmatter: a rebuild fixes it.
  if (error && adapted) return [STATUS.LOST, `${tool} will not load it yet: ${error.message} Its adapted copy has not been built.`, ['repo', 'sync', '--no-fetch']];
  if (error) return [STATUS.LOST, `${tool} will not load it: ${error.message}`];
  const warn = findings.find((f) => f.severity === 'warn');
  return warn ? [STATUS.DEGRADED, warn.message] : [STATUS.OK, `meets the rules for ${tool}`];
}

const sameContent = (a, b) => { try { return digestSkill(a).digest === digestSkill(b).digest; } catch { return false; } };

/** [status, summary] for where the description stands in the tool's listing. */
function listingStep({ folder, skill, config }) {
  const skills = lintFolder(folder).map((l) => ({ name: l.folder, description: l.description }));
  const where = describeListing(skills, skill, { budgetChars: config.listingBudgetChars, contextTokens: config.contextTokens });
  if (!where) return [STATUS.OK, 'not listed here'];
  if (where.status === 'shown') return [STATUS.OK, 'its description fits the listing'];
  if (where.status === 'no-description') return [STATUS.DEGRADED, 'it has no description, so the agent cannot choose it on its own; calling it by name still works'];
  return [STATUS.DEGRADED, `its description may be cut from the listing (about ${where.budgetChars.toLocaleString('en-US')} characters are shown); calling it by name still works`];
}

module.exports = { explainSkill, STEP, STATUS, ORDER };
