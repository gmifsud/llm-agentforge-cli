# agentforge

> Repo bootstrap for agent-driven workflows. Drop a token-optimised `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` into any project and link the shared skill vault into the right dot-folder. One command. Idempotent. Refuses rather than guesses.

**New here?** Read [docs/USER-GUIDE.md](docs/USER-GUIDE.md): concepts, a first-fifteen-minutes walkthrough, everyday jobs and what every refusal means.

**Dashboard:** [docs/DASHBOARD.md](docs/DASHBOARD.md) covers the local Fleet, Skills, Sets and scoped wiring views. Actions queue into a compact Changes summary; open its review modal before applying, hide it while browsing, and follow each step's progress and outcome. Hiding keeps the run alive in this tab; reloading does not recover it.

## Why

Every new project follows the same ritual: write a `CLAUDE.md` that respects the [token-management strategies](../llm-skill-vault/Claude_Token_Management_Strategies.md), junction `.claude/skills/` to the central vault, repeat for `.codex/`, `.agents/` or `.gemini/`. `agentforge` makes that one command, and `agentforge repo` aggregates skills from external repositories into one merged view.

## Layout

```
llm-agentforge-cli/
├── agentforge.ps1          # thin forwarder → node src/cli/main.js
├── agentforge.sh           # thin forwarder → node src/cli/main.js
├── repo.js                 # compatibility shim: `node repo.js …` == `agentforge repo …`
├── tool.manifest.json      # gd-tool-harness registration (preview / apply / risk per command)
├── src/
│   ├── cli/                # argument parsing (both spellings), output, exit codes
│   ├── application/        # use cases: sources, sync, project (init/link/doctor)
│   ├── deployment/         # plan (read-only) · apply (the only mutator) · build-view (staged swap)
│   ├── discovery/          # manifest + SKILL.md discovery with containment checks
│   ├── domain/             # target matrix, source-ID rules, errors
│   └── infra/              # paths/config, git (execFile), filesystem inspection
├── tests/                  # node --test, real temp directories
├── templates/              # CLAUDE.md.tmpl · AGENTS.md.tmpl · GEMINI.md.tmpl
└── scripts/archive-skills.ps1
```

Requires Node.js 22+. No dependencies.

## Targets

| Target    | Doc         | Dot folder  | Use case                               |
| --------- | ----------- | ----------- | -------------------------------------- |
| `claude`  | `CLAUDE.md` | `.claude/`  | Claude Code CLI (default)              |
| `codex`   | `AGENTS.md` | `.codex/`   | OpenAI Codex CLI                       |
| `generic` | `AGENTS.md` | `.agents/`  | Cursor, Kilo, anything AGENTS.md-aware |
| `gemini`  | `GEMINI.md` | `.gemini/`  | Gemini CLI                             |
| `all`     | all docs    | all four    | belt-and-braces (`AGENTS.md` written once) |

## Quick start

### Windows (PowerShell)

```powershell
# One-time wiring in $PROFILE
function agentforge { pwsh -NoProfile -File "D:\Repos\LLM\llm-agentforge-cli\agentforge.ps1" @args }

cd D:\Repos\my-new-app
agentforge init -Name my-new-app -Stack "TypeScript / Vite / .NET 8"
```

### WSL2 / Linux / macOS

```bash
echo 'alias agentforge="bash /mnt/d/Repos/LLM/llm-agentforge-cli/agentforge.sh"' >> ~/.zshrc
chmod +x /mnt/d/Repos/LLM/llm-agentforge-cli/agentforge.sh
source ~/.zshrc

cd ~/repos/my-new-app
agentforge init --name my-new-app --stack "TypeScript / Vite / .NET 8"
```

Both spellings are accepted everywhere: `-Path X -Target all -DryRun` or `--path X --target all --dry-run`.

## Commands

### `init` — full bootstrap

```powershell
agentforge init -Path D:\Repos\my-new-app -Target claude -Name my-new-app `
  -Stack "TypeScript / Vite / .NET 8" -BuildCmd "pnpm build" -TestCmd "pnpm test" -RunCmd "pnpm dev"
```

Writes the instruction doc (skipped if it exists, unless `--force`), links `<dot>/skills` to the vault, and adds `<dot>/skills` to `.gitignore`.

### `link` — create, merge or repoint the skills folder

```powershell
agentforge link -Target claude
```

What happens depends on what is already at `<dot>/skills`:

| Destination                     | Default (preserve)                         | `--force`                        | `--force --no-preserve`          |
| ------------------------------- | ------------------------------------------ | -------------------------------- | -------------------------------- |
| missing                         | create link                                | create link                      | create link                      |
| link → this vault               | nothing to do                              | nothing to do                    | nothing to do                    |
| link → another vault, or broken | **refused** (exit 3); never merged into    | remove link, relink              | remove link, relink              |
| ordinary directory              | copy in missing vault entries, keep yours  | same                             | delete directory, create link    |
| file                            | refused                                    | refused                          | refused                          |

Removing a link never touches what it points at. A plan is re-checked at apply time; if the destination changed in between, apply refuses (`STALE_PLAN`).

### `doctor` — diagnose

```powershell
agentforge doctor -Path .          # add --json for a machine-readable report
```

```
→ agentforge doctor
  Project : D:\Repos\my-new-app
  Vault   : D:\Repos\LLM\llm-skill-vault\skills (env)

✓ vault present (321 skills with SKILL.md)
  claude    doc:✓  link:✓  link
             ↳ → D:\Repos\LLM\llm-skill-vault\skills
  codex     doc:·  link:·
```

Exit code 1 when the vault is unusable or any link is broken.

Each agent's row says what its skills folder really is, with one mark: `✓` a link to the library or a set, `~` a copy that is up to date, `!` something to look at, `✗` broken, `·` not used. The folder kinds are library link, set link, vault-only link, copy (fresh or out of date), unrelated folder, partly matching folder and broken link. Every `!` row prints the exact `link` command that fixes it: a plain folder is merged into and never replaced, and `--force` only repoints a link. When sources are registered, a link to the vault alone is a `!`, and `doctor` says how many skills from injected repositories it does not reach. A merge into a plain folder records what it copied, so the folder is then a copy that `link --link copy` can refresh. Wiring the library does not change how many descriptions an agent shows; use a set for that.

In a git repository with other worktrees, `doctor` also lists them: how many skills folders each agent will find, and how each worktree is wired. An agent shows a skill once for every skills folder it finds, so a repository with seven wired worktrees can show one skill seven times. A worktree git lists whose folder is gone is reported as gone and is not inspected. It reads only. `--json` has the full list under `worktrees`.

### `explain` — why is this skill missing?

```powershell
agentforge explain brainstorming --target codex --path .     # add --json for scripts
```

It walks the path a skill takes and stops at the first step that loses it: `source` (some source holds a folder with that name), `merge` (the library kept it; a same-name clash is a caveat, not a loss), `set` (an agent reading a set has it in the set), `delivery` (the agent's folder really holds it), `rules` (its `SKILL.md` meets the tool's rules: Codex, Gemini and Cursor need frontmatter), `shadow` (no personal skill of the same name takes precedence) and `listing` (its description is likely to fit the listing). A lost step prints the command that fixes it where one exists. Exit 0 when the skill reaches the agent, even with a caveat; 1 when a step loses it; 2 for a missing skill name, a missing folder, or `--target all`. It reads only, asks no model, and gives the same answer every time.

### `tidy` — one skills folder instead of one per worktree

An agent shows a skill once for every skills folder it finds. In a repository with many worktrees, each wired separately, one skill appears many times. The fix is one folder that every project reads, holding a set, and no per-worktree wiring:

```powershell
agentforge set suggest                                          # what each category costs against the listing budget
agentforge set suggest --prefer development,engineering         # fills the budget in that order, prints the command
agentforge set create core --include category:development      # a shortlist that fits the listing
agentforge link --user --target codex --set core               # ~/.codex/skills; keeps what is already there
agentforge tidy --path . --target codex                         # shows the plan, changes nothing
agentforge tidy --path . --target codex --apply                 # does it
agentforge tidy --undo last                                     # puts everything back
```

`link --user` wires your home folder for one agent (it needs `--target`, not `--path`), merges into a folder that already holds your own skills, and writes no `.gitignore` or instruction file there. `tidy` refuses until that user-level folder is something agentforge manages, because removing the per-project folders would otherwise leave the agent with no skills.

It never deletes. A link is removed (never its target). Everything else that leaves a project is moved to `~/.agentforge/tidied/<id>/` with a manifest written first, and `--undo` restores it exactly. Only what is provably agentforge's goes: links to the library, a set or the vault; entries an ownership marker records; and, in a folder with no marker, entries that match the library byte for byte. An entry you edited stays unless you add `--include-edited` (it is still restorable), and your own skills and other files always stay. Each thing left is listed with the reason.

### `repo` — external skill sources

```powershell
agentforge repo add D:\Repos\LLM\llm-skills-mattpocock            # local source
agentforge repo add https://github.com/x/skills.git --name x      # git source (branch optional: git picks the remote default)
agentforge repo list
agentforge repo fetch            # clone / fast-forward git sources into ~/.agentforge/repos — never touches the view
agentforge repo sync             # fetch, then rebuild ~/.agentforge/merged-skills
agentforge repo sync --no-fetch --dry-run   # show the view that would be built (collisions, counts), write nothing
agentforge repo sync --force     # external skills override vault skills on name collision
agentforge repo remove x         # unregister; deletes the cached clone only (never a local path); view is not rebuilt
```

Skill discovery prefers `.claude-plugin/plugin.json`, falling back to a `SKILL.md` scan (depth 4). Every candidate must be a directory inside the source root, after resolving links, and contain `SKILL.md`. Links inside a source are not followed. The same rule applies to the vault.

The merged view is rebuilt by staging a complete directory of links before replacing the live path. If promotion fails, Agentforge restores the previous view. If restoring also fails, the error names the preserved backup and staging paths for recovery. This is not a crash-atomic transaction. If the view contains anything that is not a link, the rebuild refuses.

The library and sets link directly to source folders. Fetching an existing Git source can immediately change content seen by linked projects, before a rebuild; rebuilding updates membership and collision choices.

#### Skills written for the Nodus app

Some sources (for example `nodus-research-skill-marketplace`) keep plain instructions in `SKILL.md` and the name, description and category in a sibling `skill.json`. Claude Code falls back to the folder name for such a skill, but Codex, Gemini and Cursor need frontmatter and skip it. `repo sync` handles them by what each one declares:

- **A pure prompt** (no capabilities, no tools) is adapted: the library gets a copy under `~/.agentforge/adapted/<name>` whose frontmatter is built from `skill.json` (the folder name as `name`, its description). The source is never edited, and a dry run only reports it.
- **A skill that needs Nodus capabilities or tools** is left out of the library, with what it needs named in the output, because no agent could run it.
- A `SKILL.md` with no frontmatter and no `skill.json` is not touched, and `doctor` still reports it.

`explain` knows both cases: an adapted skill whose copy is not built yet says to rebuild, and one left out is lost at the `merge` step with the reason.

## Configuration

State lives in `~/.agentforge/`:

| File / dir       | Purpose                                                   |
| ---------------- | --------------------------------------------------------- |
| `repos.json`     | Source registry. Corrupt file → fail closed, never overwritten |
| `config.json`    | Optional `{ "vaultRoot": "…" }`                           |
| `repos/`         | Git clones (disposable; marker file `.agentforge-cache-root`) |
| `merged-skills/` | The generated view: one link per skill. Never a source    |

Vault root for `init` / `link` / `doctor`:

1. `--vault` / `-VaultRoot`
2. `~/.agentforge/merged-skills/` when it is built **and at least one source is registered**. Projects then get every registered source's skills; `$env:AGENTFORGE_VAULT_ROOT` and `vaultRoot` still name your primary vault for `repo sync`, and the command says so when one of them is set. Pass `--vault` to wire the vault alone.
3. `$env:AGENTFORGE_VAULT_ROOT`
4. `config.json` → `vaultRoot`
5. `~/.agentforge/merged-skills/` — only if `repos.json` exists beside it, with no sources in it (an orphaned view is ignored with a warning)
6. `~/.agentforge/vault`, with a warning that no vault is configured

A corrupt `repos.json` stops `init`, `link` and `doctor` unless you pass `--vault`, as it stops `repo sync`. Sources registered but no library built yet gives a warning to run `repo sync`.

Primary source for `repo sync` is `--vault`, then `$env:AGENTFORGE_VAULT_ROOT`, then `vaultRoot`, then the default; the view itself is refused as a source.

Link type: `--link junction|symlink|copy|none|auto` (default `auto` → junction on Windows, symlink elsewhere). `none` returns before inspecting anything and never mutates.

## Exit codes

| Code | Meaning                                                         |
| ---- | --------------------------------------------------------------- |
| 0    | ok (including "nothing to do")                                  |
| 1    | failure (git, filesystem, corrupt config, unusable vault)        |
| 2    | usage (bad option, invalid source ID, unsupported URL scheme)    |
| 3    | refused: a conflict or safety boundary; **nothing was applied** |

## Safety rules the code enforces

- Git runs as executable + argument array (`execFile`), never a shell string; clone disables hooks and submodules; URL schemes are restricted to `https://`, `ssh://`, `git@host:`.
- Source IDs are `[a-z0-9][a-z0-9_.-]{0,63}`; a cached clone is deleted only if it is an ordinary directory inside the marked cache root.
- Planning is read-only; `apply` is the only mutator and re-validates every precondition.
- `--dry-run` performs no writes, clones or config changes.
- `.gitignore` gets only the generated `<dot>/skills` entry, not the instruction doc and not the whole dot-folder.

## gd-tool-harness

`tool.manifest.json` registers each command with the harness at the right risk level (`af-doctor` ReadOnly … `af-link-repoint` Destructive) so you get preview-then-apply, approval pins and the ledger for free:

```powershell
gdt -Run af-source-fetch -Apply
gdt -Run af-view-build                 # preview (sync --no-fetch --dry-run)
gdt -Run af-init -Apply -- --path D:\Repos\my-new-app --target claude
```

The harness only scans siblings of `D:\Repos\Tools`; add this repo via a junction there or a `manifestRoots` entry in `config.global.json`.

## Testing

```bash
npm test        # node --test tests/**/*.test.js — 34 tests, all on real temp directories
```

Covers the design note's safety table: link removal leaves targets intact, user-owned skills preserved, manifest traversal and symlink escapes rejected, stale plans refused, drift reported, collisions explicit, dry run writes nothing, `none` never mutates, corrupt registry fails closed, removal never deletes a local source.

## Extending

Add a target: drop a template at `templates/<NAME>.tmpl` and add one row to `TARGETS` in `src/domain/targets.js`.

## Troubleshooting

| Symptom                                   | Cause                                              | Fix                                                        |
| ----------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------- |
| `failed to create symlink` on Windows     | No admin / Dev Mode                                | Use `--link junction` (default)                             |
| `vault root does not exist`               | Env var unset and default path missing             | Set `AGENTFORGE_VAULT_ROOT` or pass `--vault`               |
| `link to another source … rerun with --force` | `<dot>/skills` points at a different vault     | `agentforge link --force` repoints it; nothing is merged    |
| `ignoring … orphaned view`                | `merged-skills` exists but `repos.json` does not   | `agentforge repo sync`, or delete the view                 |
| `… is not a link; the view must contain only links` | Something was copied into `merged-skills`| Move it out, then `repo sync --no-fetch`                    |
| Skills missing in WSL2                    | Different filesystem mount                         | Pass `--vault /mnt/d/Repos/LLM/llm-skill-vault/skills`      |

## Naming history

Considered: `agentkit`, `prab`, `claudeforge`, `vault-init`, `agentboot`. Settled on **agentforge** — neutral across agents, evokes scaffolding, no NPM clash.
