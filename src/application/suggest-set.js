'use strict';
/**
 * A starter set that fits the listing budget. Read-only: it proposes a `set create` command and writes nothing.
 *
 * It never guesses what you work on. It shows what each category costs in description characters, and when you name
 * categories (`preferred`, in order) it fills the budget with them. A category that does not fully fit keeps its shortest
 * descriptions, the same rule the agent's own listing uses, and the rest are excluded by name. The proposal is checked by
 * resolving the rules it describes, so what it says fits really does.
 */
const { computeLibrary } = require('./sync');
const { describeEntries } = require('./sets');
const { resolveSet } = require('../domain/sets');
const { estimateListing, PER_ENTRY_CAP } = require('../discovery/listing-budget');

const NO_CATEGORY = '(no category)';
const lc = (s) => String(s).toLowerCase();
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
const chars = (e) => Math.min((e.description || '').length, PER_ENTRY_CAP);

/**
 * Returns { budgetChars, groups: [{ name, skills, chars }], unknown, proposal }.
 * `proposal` is null unless categories were preferred; otherwise
 *   { rules, skills, chars, fits, cut: [skills left out of an included category], skippedCategories, command }
 * where `command` is the arguments after "agentforge" for `set create`, or null for an empty set.
 */
function suggestSet({ paths, env, preferred = [], budgetChars, name = 'starter' }) {
  const { config, view } = computeLibrary({ paths, env });
  const entries = describeEntries(view.entries);
  const budget = budgetChars ?? estimateListing([], { budgetChars: config.listingBudgetChars, contextTokens: config.contextTokens }).budgetChars;

  const byCategory = new Map();
  for (const e of entries) {
    const label = e.category || NO_CATEGORY;
    if (!byCategory.has(lc(label))) byCategory.set(lc(label), { name: label, entries: [] });
    byCategory.get(lc(label)).entries.push(e);
  }
  const groups = [...byCategory.values()].map((g) => ({ name: g.name, skills: g.entries.length, chars: g.entries.reduce((n, e) => n + chars(e), 0) })).sort(byName);
  if (!preferred.length) return { budgetChars: budget, groups, unknown: [], proposal: null };

  const unknown = [], skippedCategories = [], includes = [], excludes = [], cut = [];
  let used = 0;
  for (const want of [...new Set(preferred.map(lc))].map((k) => preferred.find((p) => lc(p) === k))) {
    const group = byCategory.get(lc(want));
    if (!group) { unknown.push(want); continue; }
    const shortestFirst = [...group.entries].sort((a, b) => chars(a) - chars(b) || byName(a, b));
    const keep = [], drop = [];
    for (const e of shortestFirst) {
      if (drop.length === 0 && used + chars(e) <= budget) { used += chars(e); keep.push(e); } else drop.push(e);
    }
    if (!keep.length) { skippedCategories.push(group.name); continue; }
    if (group.name === NO_CATEGORY) { for (const e of keep) includes.push({ type: 'skill', value: e.name }); continue; }
    includes.push({ type: 'category', value: group.name });
    for (const e of drop) { excludes.push({ type: 'skill', value: e.name, exclude: true }); cut.push(e.name); }
  }

  const rules = [...includes, ...excludes];
  const resolved = rules.length ? resolveSet({ rules }, entries) : { entries: [] };
  const total = resolved.entries.reduce((n, e) => n + chars(e), 0);
  const command = rules.length
    ? ['set', 'create', name, ...includes.flatMap((r) => ['--include', `${r.type}:${r.value}`]), ...excludes.flatMap((r) => ['--exclude', `${r.type}:${r.value}`])]
    : null;
  return { budgetChars: budget, groups, unknown, proposal: { rules, skills: resolved.entries.length, chars: total, fits: total <= budget, cut, skippedCategories, command } };
}

module.exports = { suggestSet, NO_CATEGORY };
