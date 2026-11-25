'use strict';
/**
 * Nodus-format skills in the library (see src/discovery/nodus.js): decide, per skill, whether it becomes an agent skill.
 *
 * A pure prompt is adapted: a copy under ~/.agentforge/adapted/<name> with frontmatter built from skill.json, written by
 * the same build that makes kept copies, so the source is never edited. A skill that needs Nodus capabilities is left
 * out of the library, because no agent could run it. Planning here only reads; `repo sync` writes the copies.
 */
const fs = require('node:fs');
const path = require('node:path');
const { readNodusPackage } = require('../discovery/nodus');
const { normaliseDescription } = require('../domain/kept');

const DESCRIPTION_MAX = 900;

/**
 * Returns { entries, adaptations, notAdapted }.
 *   entries      the library's entries without the skills that need Nodus; an adapted one carries `adapted: true` and,
 *                until its copy is built, its original path
 *   adaptations  [{ name, originalPath, description }] in the shape the kept-copy build takes
 *   notAdapted   [{ name, source, needs }] the skills left out, and what they need
 */
function planAdaptation(entries) {
  const kept = [], adaptations = [], notAdapted = [];
  for (const entry of entries) {
    // Cheap first: only a folder with a skill.json beside its SKILL.md can be a Nodus package.
    const pkg = !entry.kept && fs.existsSync(path.join(entry.absolutePath, 'skill.json')) ? readNodusPackage(entry.absolutePath) : null;
    if (!pkg) { kept.push(entry); continue; }
    if (pkg.needs.length) { notAdapted.push({ name: entry.name, source: entry.source, needs: pkg.needs }); continue; }
    const description = normaliseDescription(pkg.description).slice(0, DESCRIPTION_MAX).trim();
    adaptations.push({ name: entry.name, originalPath: entry.absolutePath, description });
    // The description and category the copy will have, so a set or the budget counts it before it is built.
    kept.push({ ...entry, adapted: true, adaptedDescription: description, adaptedCategory: pkg.category });
  }
  return { entries: kept, adaptations, notAdapted };
}

module.exports = { planAdaptation };
