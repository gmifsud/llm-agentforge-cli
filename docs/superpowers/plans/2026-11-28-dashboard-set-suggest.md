# Dashboard set suggest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The set editor can fill its unsaved rules from `suggestSet`. Saving remains the existing `set.save` review, and asking for a suggestion writes nothing.

**Architecture:** `GET /api/v1/set-suggest` returns `suggestSet` as-is. The editor already holds `rules` as a signal and already refuses to save until the user reviews. A proposal replaces that signal. It does not call `save()`.

**Tech Stack:** Node.js 22+ CommonJS, `node:test`. Angular 22, vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-dashboard-cli-reach-design.md`, section "Slice: set suggest". Ship this after the Nodus catalogue plan, so the editor's live count uses adapted categories.

## Global Constraints

- The handler calls `suggestSet({ paths, env, preferred, budgetChars, name })` from `src/application/suggest-set.js`. Do not reimplement the budget fill.
- `preferred` is the repeated `prefer` query values, split on commas as well, so one `prefer=a,b` and two `prefer=a&prefer=b` produce the same list. Empty pieces are dropped.
- `name` defaults to `starter` when omitted. `budgetChars` is omitted, so the function uses the config's listing budget.
- No query key other than `name` and `prefer`.
- The GET writes nothing. The editor does not call `save()` from the suggestion.
- British English in the editor's new lines.
- Server task ends with `npm test`. Angular task ends with `npm run dashboard:test`.

## Review Focus

1. **No `prefer`.** `proposal` is null and `groups` is an array. Test in Task 1.
2. **A category that does not exist.** The fixture's skills have no `category` field. `preferred: ['no-such-category']` returns `unknown` deep-equal to `['no-such-category']` and a proposal with no include rules. Test in Task 1.
3. **Repeated `prefer` and a comma list.** Both parse to the same `preferred` array. Test the parser, not two HTTP servers: export nothing new if the parsing sits in the method. Pass the already-split array into `suggestSet` from the route, and test the splitter as `preferList(searchParams)`.
4. **The editor replaces unsaved rules and does not save.** A component test is not required if `applyProposal(rules, proposal)` is the pure function the editor calls. It returns `proposal.rules` and does not touch storage. Test in Task 2.
5. **A proposal that cuts skills.** `proposal.cut` is shown as names left out, and those names are exclude rules already inside `proposal.rules`. The editor does not add a second exclude. Test that `applyProposal` returns the rules unchanged, including their `exclude: true` entries.

---

## File Structure

| File | Responsibility |
|---|---|
| `dashboard/server/read-service.js` | `suggestSetFor({ name, preferred })` |
| `dashboard/web/src/app/suggest-set.ts` (new) | `preferList`, `applyProposal` |
| `dashboard/server/http.js`, `read-worker.js` | `GET /api/v1/set-suggest` |
| `dashboard/contracts.d.ts` | `SetSuggestion` matching `suggestSet`'s return |
| `dashboard/web/src/app/set-editor.ts` | Table, fill button |
| `docs/DASHBOARD.md` | Three sentences under Sets |

### Task 1: The read

**Files:**
- Modify: `dashboard/server/read-service.js`, `http.js`, `read-worker.js`, `dashboard/contracts.d.ts`
- Create: `dashboard/web/src/app/suggest-set.ts` (`preferList` only in this task; the server can hold its own copy if the server cannot import the Angular file). Put `preferList` in `dashboard/server/suggest-query.js` so the server test does not import Angular.
- Test: `tests/dashboard-suggest-set.test.js`

**Interfaces:**
- Produces: `preferList(values: string[]): string[]`. Splits each value on commas, trims, drops empties, strips a leading `category:` case-insensitively.
- Produces: `ReadService.suggestSetFor({ name, preferred })` returns `{ budgetChars, groups, unknown, proposal }` as `suggestSet` defines it. `proposal.command` stays the CLI argv. The editor does not run it.

- [ ] **Step 1: Write the failing test**

`preferList(['development,engineering', 'refactoring'])` deep-equals `['development', 'engineering', 'refactoring']`. `preferList(['category:development', ''])` deep-equals `['development']`.

`suggestSetFor({ name: 'core', preferred: [] })` returns `proposal === null` and `Array.isArray(groups)`.

`suggestSetFor({ name: 'core', preferred: ['no-such-category'] })` has `unknown` deep-equal to `['no-such-category']`.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test tests/dashboard-suggest-set.test.js`

Expected: FAIL

- [ ] **Step 3: Implement**

`suggest-query.js` exports `preferList`. The route collects every `prefer` value, runs `preferList`, and passes the result. `name` is the query value or `'starter'`. Register the route and the worker case. Allow query keys `name` and `prefer` only.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test tests/dashboard-suggest-set.test.js && npm test`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/suggest-query.js dashboard/server/read-service.js dashboard/server/http.js dashboard/server/read-worker.js dashboard/contracts.d.ts tests/dashboard-suggest-set.test.js
git commit -m "feat(dashboard): read a set suggestion without saving it"
```

### Task 2: Fill the editor

**Files:**
- Modify: `dashboard/web/src/app/suggest-set.ts` (add `applyProposal`)
- Test: `dashboard/web/src/app/suggest-set.spec.ts`
- Modify: `dashboard/web/src/app/set-editor.ts`
- Modify: `docs/DASHBOARD.md`

**Interfaces:**
- Consumes: `proposal.rules` is `SetRule[]`
- Produces: `applyProposal(proposal: { rules: SetRule[], cut: string[], skippedCategories: string[] } | null): SetRule[] | null`. Null proposal returns null, meaning the editor keeps its rules.

- [ ] **Step 1: Write the failing test**

A proposal whose rules are `[{ type: 'category', value: 'development' }, { type: 'skill', value: 'orcaflex-spec-audit', exclude: true }]` comes back from `applyProposal` deep-equal, including `exclude: true`. `applyProposal(null)` is null.

- [ ] **Step 2: Run the test and confirm it fails**

Run the vitest spec.

Expected: FAIL

- [ ] **Step 3: Implement**

The editor grows a "Suggest a set" control. With no categories chosen it shows `groups` (name, skill count, characters). Choosing categories requests the route and, when `proposal` is non-null, `this.rules.set(applyProposal(proposal))`. It shows `cut` as left out and `skippedCategories` as not fitting. It does not call `save()`. The existing Save set button remains the only write.

Add three sentences under Sets in `docs/DASHBOARD.md`: the table, that filling the editor writes nothing, and that Save set is the review that writes it.

- [ ] **Step 4: Run the dashboard tests**

Run: `npm run dashboard:test`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/web/src/app/suggest-set.ts dashboard/web/src/app/suggest-set.spec.ts dashboard/web/src/app/set-editor.ts docs/DASHBOARD.md
git commit -m "feat(dashboard): fill the set editor from a suggestion"
```
