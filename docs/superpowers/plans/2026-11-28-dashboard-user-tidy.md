# Dashboard home link and tidy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The review sheet can wire the home skills folder for one agent, tidy one agent's per-worktree folders, and undo the last tidy. Each of those is a preview that writes nothing, then an apply that calls the functions the command line already uses.

**Architecture:** Three new change kinds on `WriteService`. `user.link` plans with `planProject` against the home directory. `tidy.apply` calls `planTidy` in the preview and calls it again inside `run` before `applyTidy`. `tidy.undo` calls `undoTidy`. The client sends only ids, never a plan.

**Tech Stack:** Node.js 22+ CommonJS, `node:test`. Angular 22, vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-dashboard-cli-reach-design.md`, section "Slice: home folder and tidy". This plan is last in the set.

## Global Constraints

- `user.link` args are `{ target: string, set: string | null }`. There is no `force`, `noPreserve`, or `path` argument. `preserve` passed to `planProject` is true. `force` is false. `gitignore` is false. `withDoc` is false. `projectRoot` is `paths.homedir`.
- `tidy.apply` args are `{ projectId: string, target: string }`. `includeEdited` is false. Preview does not call `applyTidy`. Apply calls `planTidy` again and passes that plan to `applyTidy`.
- `tidy.undo` args are `{ id: string }` and the id defaults to `'last'` when omitted.
- Preview lines for a tidy spell out at most twenty names. A longer list is a count.
- When `path.parse(projectPath).root` differs from `path.parse(paths.tidiedDir).root`, the preview includes one warn line that the moves copy across drives.
- A `refused` error from `planTidy` or `undoTidy` is `ok: false` with that message in `conflicts`, not a thrown 500.
- British English in the new titles and lines.
- Tasks end with `npm test`. The Angular task also ends with `npm run dashboard:test`.

## Review Focus

1. **`user.link` has no way to replace the home folder.** The kind accepts no `noPreserve`. A preview with an extra `noPreserve: true` in args ignores it and still plans with `preserve: true`. Test in Task 1 by passing the extra field and asserting the planned actions do not include a delete of the home skills folder. Use a home folder that already contains one skill of the owner's and assert that file is still there after apply.
2. **Tidy preview writes nothing.** Snapshot the tree before and after `preview`, the same `contentSnapshot` helper `tests/dashboard-fixtures.js` exports. Test in Task 2.
3. **Apply re-plans.** The client args are only `projectId` and `target`. There is no `plan` field. Test in Task 2 that a change with a `plan` property still tidies from disk (the extra property is ignored).
4. **Edited skills stay.** A worktree entry whose content differs from the library is a left-alone line, and the file is still in the worktree after apply. Test in Task 2.
5. **Undo of an already undone tidy.** The second `tidy.undo` is a refusal and the tree matches the snapshot taken after the first undo. Test in Task 2.
6. **A repository with no other worktree.** `planTidy` throws usage. The preview is `ok: false` and names that there is nothing to tidy. Test in Task 2.

---

## File Structure

| File | Responsibility |
|---|---|
| `dashboard/server/write-service.js` | `user_link`, `tidy_apply`, `tidy_undo`; add the three kinds to `KINDS` |
| `dashboard/contracts.d.ts` | The three kinds on `ChangeKind` |
| `dashboard/web/src/app/store.ts` | `linkUser`, `tidy`, `undoTidy` queue methods |
| `dashboard/web/src/app/project-detail.ts` | Tidy on the open project, for one agent |
| `dashboard/web/src/app/fleet-forms.ts` or the existing wire form | Home-folder link, one agent, optional set |
| `docs/DASHBOARD.md` | The three rows in the changes table |

Build the home-folder control on the existing wire form if that form already chooses agents. Do not add a page.

### Task 1: Link the home folder

**Files:**
- Modify: `dashboard/server/write-service.js` (`KINDS`, `user_link`)
- Modify: `dashboard/contracts.d.ts`
- Test: `tests/dashboard-user-link.test.js`

**Interfaces:**
- Consumes: `planProject` and `applyPlan` from `src/deployment/plan.js` and `src/deployment/apply.js`, the same pair `project_wire` uses
- Produces: change kind `user.link`

- [ ] **Step 1: Write the failing test**

On a `WriteService` whose home already has `~/.codex/skills/mine/SKILL.md`, preview `{ kind: 'user.link', args: { target: 'codex', set: null, noPreserve: true } }`. Expect `ok === true`, a warn line matching `/whole library/`, and no line matching `/no-preserve/`. Apply the returned args (not the request args). The file `mine/SKILL.md` is still there. A second test with a set name that does not exist is `ok === false` and the conflict names the set.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test tests/dashboard-user-link.test.js`

Expected: FAIL because the kind is unknown.

- [ ] **Step 3: Implement**

Add `'user.link'` to `KINDS`. `user_link` reads `target` and `set` only. Plan with the constraints in Global Constraints. The vault root is the set's view when `set` is a non-empty string (`setsApp.viewForLink`), otherwise `this.paths.mergedSkills`. Map conflicts from the plan onto `conflicts`. `run` calls `applyPlan` on each plan that has no conflicts.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test tests/dashboard-user-link.test.js && npm test`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/write-service.js dashboard/contracts.d.ts tests/dashboard-user-link.test.js
git commit -m "feat(dashboard): review a link into the home skills folder"
```

### Task 2: Tidy and undo

**Files:**
- Modify: `dashboard/server/write-service.js`
- Modify: `dashboard/contracts.d.ts`
- Test: `tests/dashboard-tidy.test.js`

**Interfaces:**
- Consumes: `planTidy`, `applyTidy`, `undoTidy` from `src/application/tidy.js`
- Produces: `tidy.apply`, `tidy.undo`
- `WriteService` already has `this.git`. Pass it to `planTidy`.

- [ ] **Step 1: Write the failing test**

This test needs a git repository with two worktrees. Use the pattern in `tests/worktrees.test.js` (`git worktree add`) inside the dashboard fixture's project, and point one worktree's `.codex/skills` at a link to the library and another's at a plain folder that contains one byte-identical library skill and one edited skill.

Before preview, `contentSnapshot` the root. Preview `{ kind: 'tidy.apply', args: { projectId, target: 'codex', plan: { forged: true } } }`. The snapshot is unchanged. `ok === true`. Lines mention the link removal and the edited skill as left alone, and do not list more than twenty names (the fixture is small; assert the edited name appears and the identical name appears as a move).

Apply using `{ projectId, target: 'codex' }` only. The link is gone, the identical skill has moved under `paths.tidiedDir`, and the edited skill is still in the worktree.

`tidy.undo` with `{ id: 'last' }` puts the link and the moved skill back. A second undo is `ok === false` and matches `/already undone/`.

A project that is not a git worktree set: preview `ok === false` and the conflict matches `/nothing to tidy/`.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test tests/dashboard-tidy.test.js`

Expected: FAIL because the kind is unknown.

- [ ] **Step 3: Implement**

Add the two kinds. Preview and `run` for tidy each call `planTidy` with `includeEdited: false`. `run` then calls `applyTidy`. Build the lines from `plan.totals` and the leave reasons. Cap spelled-out names at twenty. Add the cross-drive warn when the roots differ. `tidy_undo`'s `run` calls `undoTidy`. Its preview does not. It reads `paths.tidiedDir` itself: a subdirectory counts when it contains `manifest.json` (the filename `tidy.js` already writes; confirm the constant `MANIFEST` in that file and use the same filename). `id` of `last` uses the last such directory in sort order, which is what `findManifest` does. No manifest is `ok: false` with `There is no tidy to undo.` A manifest whose `status` is `undone` is `ok: false` with `Tidy ${id} was already undone.` Those are the `status` strings `tidy.js` writes (`applied`, then `undone`). Do not export `findManifest`.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test tests/dashboard-tidy.test.js && npm test`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/write-service.js dashboard/contracts.d.ts tests/dashboard-tidy.test.js
git commit -m "feat(dashboard): review tidy and its undo"
```

### Task 3: The two controls

**Files:**
- Modify: `dashboard/web/src/app/store.ts` (`linkUser`, `tidy`, `undoTidy`)
- Modify: the wire form and `project-detail.ts`
- Modify: `docs/DASHBOARD.md` (three rows in the changes table)
- Test: `dashboard/web/src/app/store.spec.ts` (one test per method, that it queues the kind and does not include `noPreserve`, `force`, `includeEdited`, or `plan`)

**Interfaces:**
- Consumes: the three kinds
- Produces: `linkUser(target: string, set: string | null)`, `tidy(projectId: string, target: string)`, `undoTidy(id = 'last')`

- [ ] **Step 1: Write the failing tests**

Each method pushes exactly one change of the matching kind. `linkUser('codex', 'core')` args are `{ target: 'codex', set: 'core' }` and nothing else. `tidy` args are `{ projectId, target }` only. `undoTidy()` args are `{ id: 'last' }`.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `npm run dashboard:test`

Expected: FAIL

- [ ] **Step 3: Implement**

Queue the three kinds. On the wire form, "Also wire my home folder" is off unless a single agent is chosen. It queues `linkUser` instead of `project.wire` when that box is on, and it requires the set select when the warning about the whole library would apply: the box can still be used with no set, and the preview carries the warning. Do not hide the warning in the client.

On the project panel, "Tidy this agent's other worktrees" shows for one wired agent and queues `tidy`. After a successful tidy result, the result sheet is the existing one; add no second undo UI beyond a button "Undo last tidy" that queues `undoTidy()`.

Add the three rows to the changes table in `docs/DASHBOARD.md`, including what each never does: `user.link` never replaces the home folder and never writes `.gitignore` there; `tidy.apply` never deletes and never moves an edited skill; `tidy.undo` never restores through a folder that is now a link.

- [ ] **Step 4: Run the dashboard tests**

Run: `npm run dashboard:test`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/web/src/app/store.ts dashboard/web/src/app/store.spec.ts dashboard/web/src/app/project-detail.ts docs/DASHBOARD.md
git commit -m "feat(dashboard): offer home-folder link and tidy from the existing screens"
```

Include whichever form file gained the home-folder control in that commit.
