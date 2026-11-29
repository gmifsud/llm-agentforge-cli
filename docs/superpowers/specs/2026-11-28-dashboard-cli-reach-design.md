# Dashboard reach: the solidified CLI jobs, on the screens that already exist

Date: 2026-11-28 · Status: draft for review · Owner: grego

## Intent

The command line now says what each agent's skills folder is, why one skill is missing, which set fits the listing budget, how to wire the folder every project reads, and how to remove the per-worktree copies once that folder exists. Nodus-format skills are adapted or left out when the library is built. The dashboard is the place those jobs are done by hand. It should offer the same answers and the same writes, on the screens it already has, through the same review-then-apply sheet.

## Why this shape

A second copy of the command line, one new page per command, would drift from the screens people already use and from the rule that nothing is written until a change is reviewed. Each job lands where the dashboard already shows the thing it is about.

Two facts in the current code decide the shape:

- The catalogue is built by `computeView` inside `dashboard/server/read-service.js`. The command line then runs `planAdaptation` (`src/application/adapt.js`) and the dashboard does not, so a Nodus skill can be "in the library" on the page and left out of the library the command line built.
- `inspectRepo` (`src/application/worktrees.js`) inspects every worktree. The catalogue already calls `project()` once per remembered project. A worktree scan there would run on every refresh.

## Goals

1. A project panel shows the same wiring kind, summary and fix as `doctor`, and the fix button queues a change the dashboard already knows how to apply.
2. Opening a project loads how many worktrees have a skills folder for each agent. That load is not part of the catalogue refresh.
3. The catalogue uses the same adapted library as the command line: a pure-prompt Nodus skill is marked adapted, and one that needs Nodus capabilities is not a library winner.
4. From a skill and one agent in one project, the page shows `explainSkill`'s steps and verdict. It writes nothing by itself.
5. The set editor can ask `suggestSet` and drop the proposed rules into the editor. Saving stays the existing `set.save` review.
6. Wiring the home skills folder, tidying a repository, and undoing a tidy are reviewed changes. Tidy never deletes, and the page cannot ask it to move skills the owner has edited.

## Non-goals

- New write paths that repeat `link`, `tidy` or `set create` in the browser.
- `tidy` with edited skills included (`includeEdited`). The page always leaves those.
- `link --user` combined with `--no-preserve` or `--force`.
- `explain --from`, `explain --ask-agent`, `doctor --fix`, bulk relinking, description overrides, on-demand skills.
- Rebuilding the library from the explain screen except by queuing the existing rebuild change when the fix is `repo sync --no-fetch`.
- Listing every skill name in the catalogue payload for the vault gap or a tidy of hundreds of folders.

## Order

The five plans are independently shippable. This order is the one that keeps later screens honest:

| Order | Plan | Depends on |
|---|---|---|
| 1 | `docs/superpowers/plans/2026-11-28-dashboard-wiring.md` | none |
| 2 | `docs/superpowers/plans/2026-11-28-dashboard-nodus.md` | none |
| 3 | `docs/superpowers/plans/2026-11-28-dashboard-explain.md` | none for correctness (`explainSkill` already adapts). Ship after 1 so a delivery fix uses the same button mapping |
| 4 | `docs/superpowers/plans/2026-11-28-dashboard-set-suggest.md` | 2, so the editor's live budget counts adapted skills the way the proposal does |
| 5 | `docs/superpowers/plans/2026-11-28-dashboard-user-tidy.md` | none. Last, because it writes the home folder and every worktree |

## Approaches

**A. One new page per command.** Closest to the CLI help text. The project panel, the set editor and the review sheet would not know about it, so the same fact would be explained twice.

**B. Call the CLI as a subprocess from the server.** The text would match, and the server would grow a shell. The dashboard's writes already go through `planProject` and `applyPlan`. A subprocess would be a second writer.

**C. Call the existing functions and queue the existing changes.** `describeWirings`, `inspectRepo`, `explainSkill`, `suggestSet`, `planAdaptation`, `planProject`, `planTidy`, `applyTidy` and `undoTidy` stay the authority. The page only displays their data and queues a change kind the write service already runs, plus two new kinds where no kind exists yet (`user.link`, `tidy.apply`, `tidy.undo`).

C is the one these plans implement. A duplicates the UI. B adds a writer.

## Shared decisions

- British English in anything the page says.
- A read stays a GET on the read worker. A write stays a change that is previewed, then applied, one at a time, by `WriteService`.
- The client never sends a plan back to be executed. Apply reads the disk again.
- No fix the page offers contains `--no-preserve`.
- `npm test` is green at the end of every server task. `npm run dashboard:test` is green at the end of every Angular task.

## Slice: wiring

On each target of a catalogue project, add `wiring` from `describeWirings`: `{ kind, mark, summary, fix }` where `fix` is the argv after `agentforge`, or null. Kinds and marks are the frozen values in `src/domain/wiring.js`.

Once per catalogue refresh, if any target is `vault-link` and sources are registered, set `vaultGap` to `{ skills, sources }` from the view already computed and the vault's skill names. Omit the name list. Null when there is no gap.

`GET /api/v1/projects/:id/worktrees` returns `inspectRepo` or null. The catalogue refresh does not call it.

The project panel shows `wiring.summary`. A button appears only from this map, in `dashboard/web/src/app/wiring-fix.ts`:

| `fix` | Intent |
|---|---|
| null, or any argv containing `--no-preserve` | no button |
| argv ending in `--force` | existing repoint (`project.wire` with `repoint: true`, `writeDocs: false`) |
| argv containing `--link` then `copy` | existing copy (`project.wire` with `link: 'copy'`, `writeDocs: false`) |
| the bare `link --path --target`, and `adoptable` is set | existing adopt |
| the bare link, and `adoptable` is null | no button |

When the panel opens it asks for worktrees. For an agent whose `folders[id]` is greater than 1, the panel says that agent will list each skill that many times. A worktree whose folder is gone is counted in the total and not described as wired.

## Slice: Nodus

After `computeView` in the catalogue, run `planAdaptation`. An adapted entry keeps its winner id and gains `adapted: { built }` on the skill. `built` is true when `paths.adaptedDir/<name>` is a directory. When it is built, the document the page reads is that directory, the same way a built kept copy is read. A skill in `notAdapted` is not a winner. The catalogue gains `notAdapted: [{ name, sourceId, needs }]`. The Skills page says, on an adapted skill, that it is a Nodus prompt given frontmatter, and lists each left-out skill with what it needs.

## Slice: explain

`GET /api/v1/projects/:id/explain?target=&skill=` returns the object `explainSkill` returns. `target` and `skill` are required. The route accepts only those two query keys. The skill panel asks this for the open project and one agent, and shows `verdict` and the steps in order. A step whose `fix` is `['repo', 'sync', '--no-fetch']` queues `library.rebuild`. Any other fix is shown as the command and is not run from this screen.

## Slice: set suggest

`GET /api/v1/set-suggest?name=&prefer=` calls `suggestSet`. `prefer` may be repeated. No prefer list returns the category table and a null proposal. The set editor shows the table, and a proposal replaces the editor's unsaved rules. Nothing is written until the existing Save set review.

## Slice: home folder and tidy

`user.link` args are `{ target, set }`. `set` may be null. It plans `link` with `projectRoot` equal to the home directory, `gitignore: false`, `withDoc: false`, `preserve: true`, `force: false`. A missing set name adds a warning line that every session will carry the whole library, and the preview stays applicable. `--no-preserve` is not an argument of this kind.

`tidy.apply` args are `{ projectId, target }`. Preview calls `planTidy` and writes nothing. The lines are the totals and, for left-alone items, the reason and a count. At most twenty names are spelled out; the rest are a count. Apply calls `planTidy` again and then `applyTidy`. `includeEdited` is never set. When the project and `paths.tidiedDir` sit on different drive letters, the preview says the moves are copies across drives.

`tidy.undo` args are `{ id }` with `id` defaulting to `last`. It calls `undoTidy`. A tidy that was already undone is a refusal, not a second write.

A repository that is not a multi-worktree git repo, or an agent with no user-level folder agentforge manages, is a refusal whose text is the error `planTidy` already throws.
