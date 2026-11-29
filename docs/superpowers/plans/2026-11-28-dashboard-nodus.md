# Dashboard Nodus catalogue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The catalogue treats Nodus-format skills the way `repo sync` does: a pure prompt stays in the library and is marked adapted, and a skill that needs Nodus capabilities is not a library winner.

**Architecture:** `refresh` already calls `computeView`. Immediately after that it calls `planAdaptation` and uses `adaptation.entries` as the library. Adapted and left-out skills are labels on the catalogue, not a new build. The copies on disk stay the job of `repo sync`.

**Tech Stack:** Node.js 22+ CommonJS, `node:test`. Angular 22, vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-dashboard-cli-reach-design.md`, section "Slice: Nodus".

## Global Constraints

- Call `planAdaptation` from `src/application/adapt.js`. Do not reimplement the needs check.
- Nothing in this plan writes `paths.adaptedDir`. A missing copy is `built: false`.
- A left-out skill remains in `skills` (it was found in a source) and is absent from `winnerIds`.
- `notAdapted[].needs` is the array `planAdaptation` produced, unchanged.
- British English in the Skills page sentences.
- Server task ends with `npm test`. Angular task ends with `npm run dashboard:test`.

## Review Focus

1. **A package whose `skill.json` declares a capability.** It is listed in `notAdapted` with that capability in `needs`, and its id is not in `winnerIds`. Test in Task 1.
2. **A package with empty `capabilities` and empty `tools`.** It stays a winner, `adapted.built` is false until the adapted directory exists, and true once `paths.adaptedDir/<name>` is a directory. Test in Task 1.
3. **A normal skill with no `skill.json`.** It is unchanged: still a winner, no `adapted` field. Test in Task 1.
4. **The adapted copy is what the page reads once it has been built.** `document()` for that skill reads `paths.adaptedDir/<name>`, not the source. Test in Task 1.
5. **`planAdaptation` throwing on one unreadable `skill.json`.** `readNodusPackage` already returns null or a package. Do not catch and drop the whole catalogue. If it throws, the catalogue refresh fails as it does for any other discovery error. No new test; this is the existing failure path.

---

## File Structure

| File | Responsibility |
|---|---|
| `dashboard/server/read-service.js` | Run `planAdaptation` on `view.entries` before winners are chosen |
| `dashboard/contracts.d.ts` | `Skill.adapted`, `Catalog.notAdapted` |
| `dashboard/web/src/app/library.ts` | The two sentences |
| `docs/DASHBOARD.md` | One short paragraph under Skills |

`view.entries` is replaced with `adaptation.entries` before the kept-copy loop and the winner loop. `adaptation.notAdapted` is mapped onto source ids with the same `byName` helper the clash loop uses (`vault` is the primary source).

### Task 1: The catalogue agrees with the command line

**Files:**
- Modify: `dashboard/server/read-service.js`
- Modify: `dashboard/contracts.d.ts`
- Test: `tests/dashboard-nodus.test.js`

**Interfaces:**
- Consumes: `planAdaptation(entries) -> { entries, adaptations, notAdapted: [{ name, source, needs }] }`
- Produces: `Skill.adapted?: { built: boolean }`
- Produces: `Catalog.notAdapted: { name: string, sourceId: string, needs: string[] }[]`

- [ ] **Step 1: Write the failing test**

Start from `fixture`. Add two folders to the attached source, each with a `SKILL.md` that has no frontmatter and a sibling `skill.json`:

- `prompt-only`: `{"name":"prompt-only","description":"A prompt.","capabilities":[],"tools":[]}`
- `needs-app`: `{"name":"needs-app","description":"Needs the app.","capabilities":["nodus:legal"],"tools":[]}`

Also leave `browser-testing` as it is (a normal skill). Refresh. Assert `winnerIds` includes the skill named `prompt-only` and excludes `needs-app`. The `prompt-only` skill has `adapted.built === false`. `notAdapted` is `[{ name: 'needs-app', sourceId: <the attached source id>, needs: ['nodus:legal'] }]`. `browser-testing` has no `adapted` key.

Create `path.join(homedir, '.agentforge', 'adapted', 'prompt-only')` as a directory containing a `SKILL.md` and refresh again. `adapted.built === true`, and `document(id)` returns text from that directory (write a distinctive first line and assert it).

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test tests/dashboard-nodus.test.js`

Expected: FAIL because `needs-app` is still a winner and `notAdapted` is undefined.

- [ ] **Step 3: Implement**

After `computeView`, `const adaptation = planAdaptation(view.entries); view.entries = adaptation.entries`. When matching winners, if `e.adapted`, set `skill.adapted = { built }` and, when built, point that skill's document directory at `path.join(this.paths.adaptedDir, e.name)` with root `this.paths.adaptedDir`. Map `notAdapted` onto the catalogue. Put `notAdapted: []` on the catalogue when the view was not built.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test tests/dashboard-nodus.test.js && npm test`

Expected: PASS. The full suite stays green, including `tests/dashboard-catalog.test.js`.

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/read-service.js dashboard/contracts.d.ts tests/dashboard-nodus.test.js
git commit -m "fix(dashboard): catalogue follows the Nodus adaptation the library uses"
```

### Task 2: Say it on the Skills page

**Files:**
- Modify: `dashboard/web/src/app/library.ts` (and its template in the same file, which is inline)
- Modify: `docs/DASHBOARD.md`
- Test: `dashboard/web/src/app/library-card.ts` is unchanged. Add the assertion next to the existing library component spec if one covers labels; otherwise a pure function `nodusLabel` is unnecessary. Assert through the component only if a spec already renders library rows. If none does, skip a new Angular spec and keep the server test as the proof. Do add the sentences.

**Interfaces:**
- Consumes: `Skill.adapted`, `Catalog.notAdapted`

- [ ] **Step 1: Write the copy**

On a skill with `adapted`: `Adapted from the Nodus layout. The source was not edited.` When `adapted.built` is false, add `The copy appears after the library is rebuilt.`

Under the table, when `notAdapted.length > 0`: `Left out, because only the Nodus app can run them:` followed by `name (needs a, b)` for each, in name order.

In `docs/DASHBOARD.md` under Skills, add those two sentences and that a rebuild on the command line or from the review sheet writes the copies.

- [ ] **Step 2: Run the dashboard tests**

Run: `npm run dashboard:test`

Expected: PASS. Existing specs that construct a `Skill` keep compiling because `adapted` and `notAdapted` are optional or defaulted. If a fixture object is missing `notAdapted`, add `notAdapted: []` where a whole `Catalog` is built.

- [ ] **Step 3: Commit**

```bash
git add dashboard/web/src/app/library.ts docs/DASHBOARD.md
git commit -m "feat(dashboard): show which Nodus skills were adapted or left out"
```
