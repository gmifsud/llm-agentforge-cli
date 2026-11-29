# Dashboard wiring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The project panel shows the same wiring summary as `doctor`, and its fix button queues a change the dashboard already applies. Worktrees load only when that panel opens.

**Architecture:** `ReadService.project` attaches `describeWirings` onto each target. One `vaultGap` is computed per catalogue refresh from the view already in hand. `GET /api/v1/projects/:id/worktrees` calls `inspectRepo`. The button choice is a pure function, `fixIntent`, so the panel cannot invent a write.

**Tech Stack:** Node.js 22+ CommonJS, `node:test`. Angular 22, vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-dashboard-cli-reach-design.md`, section "Slice: wiring".

## Global Constraints

- `wiring.kind` and `wiring.mark` are the values exported by `src/domain/wiring.js` (`WIRING`, `MARK`). Do not invent a second vocabulary.
- `wiring.fix` is the argv `fixCommand` returns, or null. The page never shells it out.
- No queued change is built from an argv that contains `--no-preserve`.
- `inspectRepo` is not called from `ReadService.refresh`.
- `vaultGap` is `{ skills: number, sources: number } | null`. The name list stays off the catalogue.
- British English in the panel's new sentence about worktrees.
- Server tasks end with `npm test`. The Angular task ends with `npm run dashboard:test`.

## Review Focus

1. **A vault link while sources are registered.** The fixture's Claude skills folder points at the vault. Expect `wiring.kind === 'vault-link'`, `wiring.mark === '!'`, and `wiring.fix` ending in `--force`. Test in Task 1.
2. **A link to a source that is not the library.** The fixture's Codex folder points at the attached source. Expect `other-link` and a fix ending in `--force`. Test in Task 1.
3. **`--no-preserve` in a fix.** `fixIntent` returns null. Test in Task 3.
4. **Catalogue refresh calling `git worktree list`.** It must not. Test in Task 2.
5. **A gone worktree.** `inspectRepo` sets `gone` and an empty `targets`. The panel counts it in the total and does not call it wired. The server test in Task 2 uses a git stub that returns one gone row; the panel copies `folders[id]` only.

---

## File Structure

| File | Responsibility |
|---|---|
| `dashboard/contracts.d.ts` | `WiringReport` on `TargetReport`; `vaultGap` on `Catalog`; `WorktreeReport` |
| `dashboard/server/read-service.js` | Attach wiring; compute `vaultGap` once; `worktrees(id)` |
| `dashboard/server/http.js`, `read-worker.js` | `GET /api/v1/projects/:id/worktrees` |
| `dashboard/web/src/app/wiring-fix.ts` (new) | `fixIntent(fix, adoptable)` |
| `dashboard/web/src/app/project-detail.ts` | Summary, button, worktree sentence |
| `docs/DASHBOARD.md` | One short paragraph on the project panel |

### Task 1: Wiring on the catalogue project

**Files:**
- Modify: `dashboard/contracts.d.ts` (`TargetReport`, `Catalog`)
- Modify: `dashboard/server/read-service.js` (`project`, and the object `refresh` returns)
- Test: `tests/dashboard-wiring.test.js`

**Interfaces:**
- Produces: `TargetReport.wiring: { kind: string, mark: string, summary: string, fix: string[] | null }`
- Produces: `Catalog.vaultGap: { skills: number, sources: number } | null`

- [ ] **Step 1: Write the failing test**

Use `fixture` from `tests/dashboard-fixtures.js` and `new ReadService(f.options)`. After `refresh()`, the Claude target (the one whose `id` is `claude`) has `wiring.kind === 'vault-link'`, `wiring.fix` deep-equal to `['link', '--path', f.project, '--target', 'claude', '--force']`, and the Codex target has `wiring.kind === 'other-link'`. `JSON.stringify(catalog)` does not contain `--no-preserve`. `vaultGap` is either null or an object with numeric `skills` and `sources` and no `names` key.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test tests/dashboard-wiring.test.js`

Expected: FAIL because `wiring` is undefined.

- [ ] **Step 3: Implement**

In `project()`, after the target object is built, call `describeWirings({ report, paths: this.paths, primaryRoot, libraryRoot: deployment.root, registered })` and set `wiring: { kind, mark, summary, fix }` from the entry for that target id. `registered` is `sources` in the catalogue having any non-primary source, or `registeredSources(this.paths) > 0` when `project()` is called on its own. Pass the same boolean both ways.

In `refresh()`, after the view exists, if any project target has `wiring.kind === 'vault-link'`, set `vaultGap` from that view. Do not call `notIncluded`: it builds the library a second time. Count `view.entries` whose `nameKey` is absent from `listSkillNames(primaryRoot)`, and set `sources` to the number of distinct `entry.source` values among those. When that count is 0, or the view was not built, `vaultGap` is null. Do not put the names on the catalogue.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test tests/dashboard-wiring.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/contracts.d.ts dashboard/server/read-service.js tests/dashboard-wiring.test.js
git commit -m "feat(dashboard): report doctor wiring on each project target"
```

### Task 2: Worktrees on demand

**Files:**
- Modify: `dashboard/server/read-service.js` (add `worktrees(id)`)
- Modify: `dashboard/server/http.js` (route, query-key allow-list)
- Modify: `dashboard/server/read-worker.js` (case)
- Modify: `dashboard/contracts.d.ts` (`WorktreeReport`)
- Test: `tests/dashboard-wiring.test.js`

**Interfaces:**
- Consumes: `inspectRepo({ paths, env, projectRoot, git, cliVault })` from `src/application/worktrees.js`
- Produces: `ReadService.worktrees(id): WorktreeReport | null` where `WorktreeReport` is `{ total: number, rows: { path: string, branch: string | null, main: boolean, current: boolean, gone: boolean, targets: Record<string, { kind: string, mark: string }> }[], folders: Record<string, number> }`

- [ ] **Step 1: Write the failing test**

Construct `ReadService` with a `git` whose `worktrees` counts calls and returns `[{ path: f.project, branch: 'main', main: true, prunable: false }, { path: path.join(f.root, 'gone'), branch: 'old', main: false, prunable: true }]`. `refresh()` leaves the count at 0. `worktrees(projectId)` returns `total === 2`, the second row `gone === true`, and increments the count by 1. An unknown id throws the same not-found error `project()` throws.

`git` is a constructor option, default `createGit()` from `src/infra/git.js`. The catalogue path must not receive a need to call it.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test --test-name-pattern "worktrees" tests/dashboard-wiring.test.js`

Expected: FAIL because `worktrees` is not a function.

- [ ] **Step 3: Implement**

`worktrees(id)` resolves the project the way `project(id)` does, then returns `inspectRepo(...)`. Add the GET route beside the existing project route. It takes no query string. Add the worker case.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test tests/dashboard-wiring.test.js`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/read-service.js dashboard/server/http.js dashboard/server/read-worker.js dashboard/contracts.d.ts tests/dashboard-wiring.test.js
git commit -m "feat(dashboard): load worktree wiring only when a project is open"
```

### Task 3: The fix button

**Files:**
- Create: `dashboard/web/src/app/wiring-fix.ts`
- Test: `dashboard/web/src/app/wiring-fix.spec.ts`
- Modify: `dashboard/web/src/app/project-detail.ts` (summary text, one button, the worktree sentence)
- Modify: `docs/DASHBOARD.md` (the project-panel bullet)

**Interfaces:**
- Consumes: `TargetReport.wiring`, `TargetReport.adoptable`, `WorktreeReport`
- Produces: `fixIntent(fix: string[] | null, adoptable: boolean): 'repoint' | 'copy' | 'adopt' | null`

- [ ] **Step 1: Write the failing test**

Assert the table in the spec: `--force` → `repoint`; `--link` `copy` → `copy`; bare link with `adoptable` true → `adopt`; bare link with `adoptable` false → null; null → null; an argv containing `--no-preserve` → null.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm run dashboard:test -- --run src/app/wiring-fix.spec.ts`

Expected: FAIL because the module does not exist. If the script has no `--run` passthrough, run the vitest file the way `package.json`'s `dashboard:test` invokes vitest, scoped to this spec.

- [ ] **Step 3: Implement**

`fixIntent` implements the table and nothing else. The panel row's status text is `wiring.summary` when `wiring` is present, otherwise the existing `agentState` text. The button calls the existing store method: `repoint`, `copyFor`, or `adopt`. It is absent when `fixIntent` returns null.

When the panel opens, fetch worktrees. If `folders[target.id] > 1`, show: `Codex will list each skill N times (N worktrees have a skills folder).` Use the agent's real name from `AGENTS`, and the count from `folders`. A failed or null response leaves the sentence out and leaves the rest of the panel up.

When `wiring.kind === 'vault-link'` and `catalog.vaultGap` is non-null, the same row adds: `N skills from M sources are not on this link.` `N` is `vaultGap.skills` and `M` is `vaultGap.sources`. Omit the sentence when `vaultGap` is null.

In `docs/DASHBOARD.md`, in the project-panel bullet, add that the row uses the same wording as `doctor`, and that the button queues Repoint, Copy instead, or Adopt.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npm run dashboard:test`

Expected: PASS, including the existing project-detail and store specs.

- [ ] **Step 5: Commit**

```bash
git add dashboard/web/src/app/wiring-fix.ts dashboard/web/src/app/wiring-fix.spec.ts dashboard/web/src/app/project-detail.ts docs/DASHBOARD.md
git commit -m "feat(dashboard): queue the doctor fix from the project panel"
```
