# Agentforge dashboard

The dashboard is the interactive way to use Agentforge. It shows where your skills come from, what is in the library, and which agent in which project reads it, as searchable lists you can act on many at a time, and a cable map for one project or folder. Everything you can do on the command line for sources, the library and projects, you can do here, and every change is shown as a plain-language plan before anything on disk moves.

## Start it

Requires Node.js 24.15 or newer for the Angular build. The CLI itself runs on Node 22 or newer.

```powershell
Set-Location D:\Repos\LLM\llm-agentforge-cli
npm --prefix dashboard/web ci --no-fund --no-audit   # first time only
npm run dashboard:build
npm run dashboard:start
```

Open the printed `http://127.0.0.1:<port>` address. Ctrl+C stops it. Options:

| Option | Effect |
| :-- | :-- |
| `--port <n>` | Use a fixed port instead of a random free one |
| `--project <folder>` | Show this folder in Projects for this session only (repeatable). Without any, the folder you start from is shown |
| `--vault <folder>` | Use this vault instead of the normal resolution |

Projects you add in the dashboard are remembered in `~/.agentforge/projects.json`, so you normally start it with no options.

## How it looks

The dashboard is dark, with one orange accent that means "your action": the primary button, anything you have queued or selected, links and the keyboard focus ring. State is never colour alone, it is always written too: green is quiet (it is fine), yellow asks for a look, red is broken. Every text colour is at least 4.5:1 on the surface it sits on, and a browser test checks the pairs.

Type is Inter for text and Roboto Mono for paths and file text, at 14 px by default so more fits on a screen; zoom the page to make it larger. Both fonts are bundled with the dashboard, so nothing is fetched from outside.

## The pages

The dashboard is built for many sources and many projects. Lists you can search and filter come first, one item opens at a time in a side panel, and the cable map is drawn for one project or one folder at a time, so nothing becomes a tangle however much you manage.

### Fleet (the home page)

Everything you manage, in one place, top to bottom:

| Part | Shows | You can |
| :-- | :-- | :-- |
| **Library** | How many skills your agents can use and from which sources, whether the library on disk is up to date, how many skill descriptions fit the listing budget, skills with problems, personal skills that hide a library skill, and personal skills you have set aside | Build or rebuild the library, browse all skills, **Restore** a skill you set aside. A second card appears when two sources have a skill with the same name: it counts the clashes that need a look and links to **Compare** |
| **Counts** | Sources, sources needing attention, sources not downloaded; projects, projects needing attention, projects with an agent the tool has not confirmed | Click a count to filter its list by it. Click it again, or **Clear**, to undo |
| **Search and layout** | One search box for both lists, and **Both**, **Sources**, **Projects** | Choose how much to show. The choice is remembered in the browser. At a narrow width the two lists stack |
| **Sources** | Your vault and every attached folder or Git repository, in priority order, with skills, state and revision | Open one, attach a repository, tick Git sources for a bulk action |
| **Projects** | Projects grouped under their folder. Each row has one status (the worst thing about its agents), a chip per wired agent, and when the tool last confirmed it | Open one, add a project, tick projects or whole folders |

Things to know:

- **Order matters, so sources are never sorted.** When two sources have the same skill, the higher one wins. *Up* and *Down* are disabled while a search or filter is active, because moving a source inside a partial list would reorder a view of the list, not the list.
- **Folders.** A project is grouped under its parent folder, headed by the last two parts of that folder. Two different folders that would share a heading are shown by their full path. A list of more than 30 projects starts collapsed; **Expand all** and **Collapse all** are above it. While you search or filter, every folder with a match is open, so a collapsed folder never hides a result.
- **Open one.** Click a name to open it in the side panel. For a source: kind, path, state, revision, its place in the order with *Move up* and *Move down*, *Show its skills*, *Fetch updates* (Git sources) and *Detach*. For a project: each agent's state, worded as `doctor` words it (with a note when several worktrees each have a skills folder, since the agent then lists every skill once per folder), its instruction file, how to call a skill in that tool, the fix that applies (*Repoint*, *Copy instead*, *Refresh copy*, *Verify*, or *Adopt* for a folder of your own skills, see below), *Wire agents*, *Show wiring*, and *Remove from list* for projects you added. The row uses the same wording as `doctor`, and its one fix button queues Repoint, Copy instead, or Adopt, whichever mends that folder; it is absent when there is nothing safe to offer. The page never runs a command. Esc or *Close details* returns focus to the row you came from; on a narrow screen the panel takes the place of the lists.
- **Several at once.** Tick Git sources or projects (a folder's box ticks every project in it, a table header's box ticks everything showing). A bar shows what is selected with **Fetch selected** and **Verify selected**. Fetching queues one fetch per Git source and a single rebuild. Verifying queues one check for each working agent the tool has not confirmed, or confirmed before the skills changed, and sends one short question per agent, on your account, only when you apply. Both only queue changes for review, and work already in the review sheet is not counted twice. Selections you cannot currently see (filtered away, or in a list the layout hides) are counted as "not showing", so a bulk action never touches something out of sight without saying so.

- **What changed since the last build.** The library is a folder of links, so a Git update can change a skill's content without any link changing. Each build records what it held (`~/.agentforge/lock.json`: source, revision and a content digest per skill). The Library card then shows a *Since the last build* line, for example "2 added, 1 content changed", which opens to the skill names, and the rebuild preview names the skills whose content changed. The record is only compared with: the library is always computed from your sources on disk, and a missing or damaged record just means there is nothing to compare with. `agentforge update` and `repo sync` print the same.
- **Everything at once.** Under the counts, **Fetch all updates (n)** queues every Git source plus one rebuild, and **Check all agents (n)** queues a check for every working agent the tool has not confirmed. Each is one list in the review sheet, and the count is exact: anything already waiting is not counted again. A source or an agent that fails does not stop the others. When a rebuild is waiting in the review sheet, it offers to add checks for the agents that read the library through a link, since a rebuild changes what they see. The same two jobs on the command line are `agentforge update` and `agentforge check`.

Agents are named for what they are: Claude Code (`CLAUDE.md`, `.claude/skills`), Codex (`AGENTS.md`, `.codex/skills`), Cursor and others (`AGENTS.md`, `.agents/skills`), Gemini CLI (`GEMINI.md`, `.gemini/skills`).

### Wiring map

How skills travel, drawn as cables: **Sources**, then the **Library**, then **Projects**. It has no menu entry. It draws **one project or one folder at a time**: open it from *Show wiring* in a project's panel, or the *Show wiring* link on a folder heading in Fleet. A folder is shown ten projects at a time, in name order, with *Previous 10* and *Next 10*. Without a choice it draws nothing and links back to Fleet; if what you chose is no longer in your list it says so.

| Cable | Meaning |
| :-- | :-- |
| Green | Live: this source feeds the library, or this agent reads the library |
| Yellow, from your vault | The agent reads your vault directly and misses everything you attached |
| Short yellow stub | The agent reads some other folder |
| Short red stub, dashed | The agent's link is broken |
| Dashed orange | A change you queued but have not applied |
| Dashed grey | A source that is not available (missing, or a Git source not downloaded yet) |

The same state is always written next to the cables in words. Repoint, copy, verify and wire work here exactly as in the panel, and each queues a change in the review sheet. On a narrow window, or zoomed in, the columns stack and the cables are hidden.

The map's address is `/map?project=<id>` or `/map?group=<folder>&page=<n>`; a page outside the folder is brought back inside it. `/fleet`, the address the fleet view was first shown at, still arrives at the home page.

### Sets

The library holds every skill, and an agent can only choose among the descriptions that fit its listing budget. A **set** is a shortlist of the library: an agent that reads a set sees every one of its descriptions. The **Sets** page lists the whole library and each set side by side, with how many skills it holds, a bar for how much of its listing an agent will see (amber when some descriptions will not fit), how many agents read it, and *Delete*.

**Create a set** opens the editor. Everything in it is local until *Save set*, which queues one change in the review sheet:

- **Rules, on the left.** Add a rule by *category*, *name pattern* (`orcaflex-*`, where `*` is any run of characters and `?` one), *source*, or one *skill*. Each rule shows how many skills it selects and how many of those are new. A rule that selects nothing is flagged and *Save set* stays off until it is removed or changed. Rules apply in order; a skill two rules both select is counted once.
- **The list, on the right.** Every skill in the library with a box: ticked means it is in the set, and the note beside it says why (the rule, "picked by hand", "left out" or "not in this set"). Ticking a skill adds it by hand, or puts back one that was left out; unticking removes a hand pick, or leaves out one a rule brought in. Search it, or show only what is in or out of the set, or has no category.
- **The budget, above the list.** Updates as you add and tick, so you can stop where every description fits. It is an estimate (about 8,000 characters of descriptions, shortest first), worded "about".
- **Suggest a set.** The editor can list the library's categories in a table (name, how many skills, how many description characters), and choosing some fills the rules with a starter set that fits the listing budget, showing what was left out and which categories did not fit. Filling the editor writes nothing. *Save set* is the review that writes it.
- **Opening a set again** loads its rules. Its name cannot change; saving replaces its rules, and every agent that reads it sees the new list at once.

**Choosing what an agent reads.** In a project's panel, once any set exists, each wired agent has *Change what Claude Code reads* (and so on). It offers the whole library or any set with each one's skill count and fit, and says plainly what changes: the agent's one skills folder will link to `~/.agentforge/views/<set>`, and **the skills outside the set are not available to that agent at all, not even by name**. *Review this change* queues it. Fleet shows the choice in the agent's chip (`Claude Code · offshore`) and its status, and the Library card has a line: how many sets, how many agents read one, how many read the whole library. A set cannot be deleted while an agent reads it. A set is built as its own folder of links with the library, and a rebuild offers to check the agents that read one.

### Skills

Every skill found in every source, searchable and filterable by source. Switch between *Everything found*, *In the library*, *Name clashes*, *Need a look* and *Have problems*. Select a skill to see where it comes from, why it is or is not what your agents get, read its `SKILL.md` as plain text, and, when another source has a skill with the same name, compare the copies and choose which one your agents get. Folders that were skipped while looking for skills, and why, are listed under the table.

**Nodus skills.** A skill written in the Nodus layout that the library can use is marked in its details: "Adapted from the Nodus layout. The source was not edited." Until the copy has been built, it adds "The copy appears after the library is rebuilt." A rebuild on the command line, or from the review sheet, writes the copies. Under the table, "Left out, because only the Nodus app can run them:" lists each skill that needs the Nodus app, as `name (needs a, b)` in name order.

**Why this skill.** Open a project in Fleet and choose *Explain a skill* (`/library?project=<id>`; the only project in the session is used without it), then pick an agent and *Why this skill*. It asks the same question as `agentforge explain` and lists each step with its status, under the verdict, and it only reads.

A step that can be mended offers *Rebuild the library* only when the fix is `agentforge repo sync --no-fetch`, which queues the usual rebuild for review. Any other fix is shown as the command to run yourself, with no button.

**A personal skill that hides a library skill.** A skill of your own in `~/.claude/skills` (or the same place for another tool) with the same name as a library skill is used instead of it. Select the library skill and its problems list shows both paths, **Yours** and **Library** (the folder the library takes its copy from), and says how they differ: identical, or different, naming whether the descriptions differ and how many files each has. *Set aside my copy* queues one change. Applying it **moves your folder, whole, to `~/.agentforge/set-aside/<tool>/<name>`** and writes a record beside it (`<name>.json`, never inside your folder), so the library's skill is used and nothing is deleted or copied. If your personal skill is itself a link (another tool may manage the folder), the link is what moves and the folder it points to is never touched; the preview says so. If the move would cross to another drive it is refused, because Agentforge never copies and then deletes your files. A skill that does not hide a library skill is not offered.

**Restore.** Everything set aside is listed under the table on the Skills page and on the Library card, with where it is held and where it goes back to. *Restore* queues the move back. It is disabled, with a note, when something is already at the original place. The place it goes back to is worked out from the tool and the name, never read from the record, so an edited record cannot send the folder elsewhere.

### Keeping both copies

When two sources have a skill with the same name, you can keep every different copy instead of choosing one. In *Name clashes*, pick the copy that keeps the plain name, then give each other copy a name that says how it differs, and a short description. **Approve** queues it and **Apply** writes it. Nothing changes before that. *Keep only one* is still there if you would rather choose.

**Claude can suggest the names.** *Suggest names* sends one short question per clash, with the differing copies, to Claude on your account, and asks you to confirm first. A suggestion only fills a field you have not typed in, and each copy says whether its text was suggested by Claude, is a plain fallback, or was typed by you. If Claude cannot be reached, a plain fallback is offered instead. You can edit every name and description, and nothing is kept until you approve and apply.

**Where the copies live.** Each decision is a `kept` rule in `~/.agentforge/config.json`. Applying it rebuilds the library, which writes a full copy of the skill into `~/.agentforge/kept/<name>` with only its name and description rewritten. Your original is never touched. On the Skills page a kept copy carries a *kept copy of ... from ...* tag, and its clash moves to *resolved*. *Stop keeping* removes the rule and its copy.

**Need a look.** A kept copy is flagged when it no longer fits its original: the original changed since you decided (so the description may be out of date), the original is gone, the name is now taken, or the original has become the copy in use. Each row says what happened and offers the fix: follow the original as it is now, rename, or stop keeping it.

### Adopting a folder of your own skills

A project whose `.claude/skills` (or another agent's) is an ordinary folder that Agentforge did not make reads in Fleet as "Has its own folder (n skills), not managed here". Its panel row has **Adopt**, which opens a box saying what happens before anything is queued:

- Your own skills stay exactly as they are, listed by name. A skill with the same name as a library skill stays yours, and the library's is not copied.
- The library's missing skills are **copied in beside yours**. Nothing of yours is moved, replaced or deleted, and no per-skill links are made.
- A record beside the folder (`<dot>/.agentforge-skills.json`) names exactly what Agentforge added, so a later *Refresh copy* replaces only those. Only that record is added to `.gitignore`: the folder itself is not, because it holds skills of yours you may commit.
- **The added folders show in git as untracked files** until you commit or ignore them. The preview says so; the library is copied in whole, so on a large library that is many folders.

*Review this change* queues it. It is offered only when the library is built, and only for a folder Agentforge has no record of. It is not offered with a set, because a copy's freshness is measured against the whole library. Once adopted, the row reads as a managed copy, and *Refresh copy* appears when the library changes.

## How changes work

Nothing you click writes to disk directly. Each action adds one or more steps to **Changes**. A compact summary appears at the bottom; **Review changes** or the header's **Changes** control opens the review modal. Queuing another action does not open it automatically.

**Collapse**, **Close** or Escape returns to the compact summary. **Hide** removes that summary and leaves Changes in the header. Both preserve pending work, outcomes and active execution. The compact/hidden preference is remembered when browser storage is available; queued operations and results are held only in this tab's memory. Hiding is safe during execution, but reloading or closing the browser can interrupt the batch and lose its results. The dashboard requests the browser's normal unload warning during a run; it cannot recover a run after reload.

1. Click an action, for example *Attach a repository*, then open Changes to review it. Steps appear in one ordered list: sources first, then the library, then projects. Attaching a folder, for instance, queues *Attach* and *Rebuild the library*, because attached skills only reach your agents through the library. Expand a step's **Details** for the complete preview; conflicts remain visible without expansion.
2. Each step is checked against your folders and described in plain words: what will be written, linked, unlinked or deleted. Lines are colour-coded: green adds, red removes, orange changes, yellow needs your attention.
3. If a step cannot be made, it says why, and *Apply* is disabled until you remove it. A step that only depends on an earlier queued step (wiring a project to a library a queued rebuild will create) is not treated as blocked.
4. *Apply* runs the steps in order, one at a time, and shows how many are done. Each one is planned again against the disk immediately before it runs, so a preview that went out of date cannot be applied blindly. If a step is refused or fails, the steps after it are not run. The exception is a fetch or a check of an agent: one of those that fails never stops the others, so a repository that cannot be reached does not cancel the rest, and the library is still rebuilt from what is on disk. Steps run one request each so a long list of checks, each of which can take a while, stays inside the server's time limit.
5. During execution each step shows Pending, Running with elapsed time, or its received outcome immediately, so earlier results remain readable while later steps run. At completion the catalogue refreshes. If a response is lost, the sent step is **Outcome unknown**: it may already have applied. Later steps are **Not run** because they were not sent. Check the affected files or the agent's history before trying the uncertain step again; refreshing the page does not prove whether that operation completed. The dashboard never automatically retries it. Close/reopen preserves the result sheet; choose **Done** to acknowledge it before starting another batch. Done does not resolve an unknown outcome or certify an agent's verification.

**Fetch takes effect through live links.** Updating an existing Git source can immediately change skill content in the library, sets and linked projects, even before rebuilding. Rebuilding updates which skills are included and which source wins a clash.

**Rebuild recovery.** A rebuild stages a complete view before replacing the live path. If promotion fails, it restores the previous view. If restoration also fails, the error names the preserved backup and staging paths; recover them before rebuilding again. The swap is not a crash-atomic transaction, and a library plus its sets are rebuilt separately.

**Previously adopted copies.** Older versions could incorrectly record a personal skill as managed after a refresh. This fix prevents new ownership mistakes, but cannot infer the original owner from an already incorrect record. If that happened, compare `<agent>/.agentforge-skills.json` with your project history or backups before another refresh; lost content must be restored from those sources.

| Action | What it does | What it never does |
| :-- | :-- | :-- |
| Attach a folder | Registers it in `repos.json`; reads it in place | Write into the folder |
| Attach a Git URL | Registers it, then downloads it into `~/.agentforge/repos/<name>` | Run Git hooks or submodules |
| Fetch updates | Fast-forwards Git sources; linked skill content can change immediately | Rebuild the library or its sets |
| Detach | Unregisters; deletes the downloaded copy of a Git source | Delete a folder source |
| Rebuild the library | Stages `~/.agentforge/merged-skills`, replaces the live path, and restores the previous view if promotion fails | Edit a source skill; silently discard a backup when restoration fails |
| Choose a winner | Saves `preferences` in `~/.agentforge/config.json`; `agentforge repo sync` honours it too | Rename or edit either skill |
| Add / remove a project | Edits `~/.agentforge/projects.json` | Touch the project folder |
| Wire agents | Writes missing instruction files, links `<agent>/skills` to the library, adds that link to `.gitignore` | Overwrite an existing instruction file, or merge into a folder linked elsewhere |
| Save a set | Writes its rules to `~/.agentforge/sets.json` and builds its folder of links in `~/.agentforge/views/<set>/` from the library's winners | Copy or edit a skill, or write into a source or your vault |
| Remove a set | Removes its rules and its folder of links. Refused while an agent reads it | Touch the skills |
| Read a set (per agent) | Repoints that one agent's skills folder at the set's folder, or back at the library | Touch the folder it pointed at before |
| Repoint | Removes the old link and links to the library | Touch the folder the old link pointed at |
| Set aside | Moves your personal skill whole to `~/.agentforge/set-aside/<tool>/<name>`, with a record beside it | Delete or copy it, move it to another drive, or touch any other personal skill |
| Restore | Moves a set-aside skill back to the place worked out from the tool and name | Overwrite what is there now, or follow the path in the record |
| Adopt | Copies the library's missing skills into your own skills folder and records which it added | Move, replace or delete anything of yours, or add your skills folder to `.gitignore` |
| Wire my home folder (`user.link`) | Links one agent's skills folder in your home folder to the library, or to one set. With no set the preview warns that the agent reads the whole library in every project | Replace the home folder, or write `.gitignore` there |
| Tidy this agent's other worktrees (`tidy.apply`) | Unlinks that agent's skills links in the repository's other worktrees and moves their unedited skills aside, once the home folder serves them, recording what it did | Delete anything, or move a skill you have edited |
| Undo last tidy (`tidy.undo`) | Puts back the links and moved skills the last tidy (or the tidy you name) recorded | Restore through a folder that is now a link |

The dashboard wires projects to the **library**, never directly to your vault, so attached sources and your collision choices always reach your agents. Use the command line if you deliberately want a vault-only link.

## Local boundary

- The server listens on `127.0.0.1` only. Page and API share one origin, with exact Host and Origin checks and no CORS.
- Reads are `GET` with a custom header. Changes are `POST` to exactly two routes, `/api/v1/changes/preview` and `/api/v1/changes/apply`, and additionally require an exact `Origin`, a second custom header, `application/json`, no query string and a body under 64 KiB. Any other method or route is refused.
- Folder paths typed in the dashboard must be absolute local paths. Network shares and WSL paths are refused, including through links. Everything else is addressed by IDs from the current session.
- Reads run in one worker with a 15-second deadline. Changes run in a second worker, one job at a time, with a 3-minute deadline so a Git download can finish. Neither queues work without limit.
- `SKILL.md` is shown as escaped text; scripts and remote images in it are never executed or loaded. Documents over 1 MiB, symbolic-link files and paths escaping their source are refused.
- No telemetry, file watcher or background job. State lives in the files listed above and in memory.

## Validation

From the repository root:

```powershell
npm test                 # core + server, including the write paths
npm run dashboard:test   # client state, tray ordering, apply flow
npm run dashboard:build
npm run dashboard:e2e    # real browser: Fleet at 150 projects, side panel, bulk actions, scoped map, preview-without-write, repoint, verify, set aside, restore, adopt, refusals, zoom, focus
git diff --check
```

Browser tests use headless Microsoft Edge on Windows. Set `AGENTFORGE_BROWSER_CHANNEL` to use another installed channel. Every test builds its own temporary vault, sources, registry and projects, and checks that previews change nothing on disk and that repointing leaves the old target untouched.

## Development

```powershell
# Terminal 1: server on a fixed port, allowing the dev origin
npm run dashboard:start -- --port 4311 --dev-origin http://127.0.0.1:4200

# Terminal 2: Angular dev server, proxying /api to it
npm --prefix dashboard/web start
```

Open `http://127.0.0.1:4200`. To try changes without touching your real setup, start the server with `USERPROFILE` pointing at an empty folder; everything it writes then goes there.

## Troubleshooting

| You see | Meaning and fix |
| :-- | :-- |
| *Dashboard assets are missing* | Run `npm run dashboard:build` |
| *The dashboard server is not responding* | The terminal running `dashboard:start` was closed. Start it again and refresh |
| A source says *Not downloaded yet* | Use *Fetch updates* on it |
| Library says *Out of date* | Sources changed since the last build. *Rebuild the library* |
| Library says *Cannot compare right now* | A source is missing or unreadable, so the dashboard will not guess what the library should hold |
| An agent *Reads your vault only* | It was linked by an older setup. *Repoint* links it to the library |
| *…points somewhere else. Use Repoint* | The agent's skills folder links to another folder. Repoint if that is not deliberate |
| *Changes must come from this dashboard page* | A request came from another page or tool. Only the dashboard's own page can make changes |
| A skill you expected is missing | Open Skills and expand *folders were skipped*. Links inside a source are never followed, so a skill that is itself a link is skipped |
