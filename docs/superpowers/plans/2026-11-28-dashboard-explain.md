# Dashboard explain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a skill, one project and one agent, the page shows why that skill does or does not reach the agent, using `explainSkill` unchanged.

**Architecture:** A GET on the read worker returns the object `explainSkill` already returns. The skill panel renders `verdict` and the steps. The only write this screen queues is the existing library rebuild, and only when a step's fix is exactly `['repo', 'sync', '--no-fetch']`.

**Tech Stack:** Node.js 22+ CommonJS, `node:test`. Angular 22, vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-dashboard-cli-reach-design.md`, section "Slice: explain".

## Global Constraints

- The handler calls `explainSkill({ paths, env, projectRoot, target, skill })` from `src/application/explain.js`. Do not re-walk the steps.
- Query keys allowed on this route are `target` and `skill` only. Both are required. Any other key is the existing 400 "Unsupported query parameter."
- `target` must be one agent id. `explainSkill` throws a usage error for `all` or a missing skill name; the route surfaces that message as a 400, not a 500.
- This route writes nothing.
- British English is already in `explainSkill`'s summaries. The panel prints them as they are.
- Server task ends with `npm test`. Angular task ends with `npm run dashboard:test`.

## Review Focus

1. **A skill the vault-only link does not hold.** In the fixture, Claude points at the vault and `browser-testing` lives only in the attached source. Expect `reaches === false` and `lostAt === 'delivery'`. Test in Task 1.
2. **`target=all`.** `explainSkill` throws `AgentforgeError` with `code === 'USAGE'`. The method rethrows a `ReadError` 400 whose message matches `/one agent/`. Test in Task 1.
3. **A query key other than `target` and `skill`.** `allowedQuery('explain', ['target', 'skill'])` is true. `allowedQuery('explain', ['target', 'skill', 'vault'])` is false. `allowedQuery('project', ['generation'])` is false. Test in Task 1.
4. **A step fix that is not a rebuild.** The panel shows the command text and does not call `queue`. Test in Task 2.
5. **The skill name differs only in case from the library entry.** `explainSkill` already folds case. Pass the fixture name as stored. No extra case test.

---

## File Structure

| File | Responsibility |
|---|---|
| `dashboard/server/read-service.js` | `explain(id, target, skill)` |
| `dashboard/server/http.js` | `GET /api/v1/projects/:id/explain` |
| `dashboard/server/read-worker.js` | case `explain` |
| `dashboard/contracts.d.ts` | `ExplainReport` matching the return of `explainSkill` |
| `dashboard/web/src/app/library.ts` | The ask-and-show control |
| `docs/DASHBOARD.md` | Two sentences under Skills |

### Task 1: The read

**Files:**
- Modify: `dashboard/server/read-service.js`, `http.js`, `read-worker.js`, `dashboard/contracts.d.ts`
- Test: `tests/dashboard-explain.test.js` (the service, plus `allowedQuery`)

**Interfaces:**
- Consumes: `explainSkill` returns `{ skill, target, projectRoot, folder, wiring: { kind, mark }, steps: { id, status, summary, fix }[], reaches, lostAt, degraded, verdict }`
- Produces: `ReadService.explain(id, target, skill)` returns that object. `fix` on a step is `string[] | null`.

- [ ] **Step 1: Write the failing test**

With `fixture` and `ReadService`: `explain(projectId, 'claude', 'browser-testing')` has `reaches === false`, `lostAt === 'delivery'`, and `steps.length === 7` in the order `source`, `merge`, `set`, `delivery`, `rules`, `shadow`, `listing`. `explain(projectId, 'all', 'browser-testing')` throws a `ReadError` whose status is 400 and whose message matches `/one agent/`. `explain(projectId, 'claude', '')` throws 400.

`allowedQuery` from `dashboard/server/constants.js`: `['target', 'skill']` is allowed for `explain`; adding `vault` is not; `generation` is not allowed for `project`.

- [ ] **Step 2: Run the test and confirm it fails**

Run: `node --test tests/dashboard-explain.test.js`

Expected: FAIL because `explain` is not a function.

- [ ] **Step 3: Implement**

Resolve the project as `project()` does. A non-string or empty `target` or `skill` throws `ReadError` 400 before calling `explainSkill`. Catch `AgentforgeError` when `code === 'USAGE'` and rethrow as `ReadError` 400 with the same message. Let any other error propagate.

Add `allowedQuery(operation, keys)` in `dashboard/server/constants.js`. It returns true for `explain` only when every key is `target` or `skill`, and for `document` and `compare` only when every key is `generation`. Every other operation accepts no keys. `http.js` calls it instead of the inline check. Register the route and the worker case.

- [ ] **Step 4: Run the test and confirm it passes**

Run: `node --test tests/dashboard-explain.test.js && npm test`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/constants.js dashboard/server/read-service.js dashboard/server/http.js dashboard/server/read-worker.js dashboard/contracts.d.ts tests/dashboard-explain.test.js
git commit -m "feat(dashboard): explain why a skill does not reach an agent"
```

### Task 2: Show the steps

**Files:**
- Modify: `dashboard/web/src/app/library.ts`
- Modify: `docs/DASHBOARD.md`
- Test: `dashboard/web/src/app/explain-fix.spec.ts` (new, for the one write decision)

**Interfaces:**
- Produces: `explainAction(fix: string[] | null): 'rebuild' | null`. Returns `'rebuild'` only when `fix` deep-equals `['repo', 'sync', '--no-fetch']`.

- [ ] **Step 1: Write the failing test**

`explainAction(['repo', 'sync', '--no-fetch'])` is `'rebuild'`. `explainAction(['link', '--path', 'P', '--target', 'claude', '--force'])` is null. `explainAction(null)` is null. `explainAction(['repo', 'sync'])` is null.

- [ ] **Step 2: Run the test and confirm it fails**

Run the vitest file the way `dashboard:test` runs, scoped to `explain-fix.spec.ts`.

Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement**

Put `explainAction` in `dashboard/web/src/app/explain-fix.ts`. On the skill panel, a control "Why this skill" takes the open project (the one in context, or the project the page already has selected; if the page has no selected project, the control stays disabled with `Open a project in Fleet first.`) and one agent id. It GETs the route and lists each step's `summary` with its `status`. The verdict is the heading. A step with `explainAction(fix) === 'rebuild'` offers the existing rebuild queue. Any other fix is shown as `agentforge` plus the argv joined by spaces, with no button.

Add two sentences to the Skills section of `docs/DASHBOARD.md`.

- [ ] **Step 4: Run the dashboard tests**

Run: `npm run dashboard:test`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add dashboard/web/src/app/explain-fix.ts dashboard/web/src/app/explain-fix.spec.ts dashboard/web/src/app/library.ts docs/DASHBOARD.md
git commit -m "feat(dashboard): show the explain steps on the skill"
```
