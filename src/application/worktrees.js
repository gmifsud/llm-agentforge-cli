'use strict';
/**
 * How every worktree of a repository wires its agents' skills. Read-only.
 *
 * Codex (and the others) list a skill once for each skills folder they find, and a repository with many worktrees can
 * have a folder in each, so one skill shows up many times. This counts the folders and says how each one is wired,
 * with the same kinds and marks `doctor` gives a single project.
 */
const fs = require('node:fs');
const { samePath } = require('../infra/fs-inspect');
const { resolveDeployRoot, loadConfig } = require('../infra/paths');
const { WIRING } = require('../domain/wiring');
const { inspectProject } = require('./project');
const { describeWirings, wiringFacts } = require('./wiring');

const isDirectory = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

/**
 * Null when `projectRoot` is not in a git repository, or its repository has no other worktree. Otherwise
 *   { total, rows: [{ path, branch, main, current, gone, targets: { <agent>: { kind, mark } } }], folders: { <agent>: n } }
 * `targets` holds only agents whose folder exists; `gone` is a worktree git lists whose folder is not there (not inspected).
 */
function inspectRepo({ paths, env, projectRoot, git, cliVault }) {
  const listed = git.worktrees(projectRoot);
  if (!listed || listed.length < 2) return null;
  const config = loadConfig(paths);
  const deploy = resolveDeployRoot({ cliVault, env, paths, config });   // the same root `doctor` itself is using
  const facts = wiringFacts({ paths, env, config });
  const scan = new Map();   // the library is read once, not once per worktree

  const rows = listed.map((wt) => {
    const row = { path: wt.path, branch: wt.branch, main: wt.main, current: samePath(wt.path, projectRoot), gone: wt.prunable || !isDirectory(wt.path), targets: {} };
    if (row.gone) return row;
    const report = inspectProject({ projectRoot: wt.path, vaultRoot: deploy.root, scan });
    const wirings = describeWirings({ report, paths, primaryRoot: facts.primaryRoot, libraryRoot: deploy.root, registered: facts.registered });
    for (const [id, w] of Object.entries(wirings)) if (w.kind !== WIRING.ABSENT) row.targets[id] = { kind: w.kind, mark: w.mark };
    return row;
  });

  const folders = {};
  for (const row of rows) for (const id of Object.keys(row.targets)) folders[id] = (folders[id] || 0) + 1;
  return { total: rows.length, rows, folders };
}

module.exports = { inspectRepo };
