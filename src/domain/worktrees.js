'use strict';
/**
 * `git worktree list --porcelain`, as data. One block per worktree, blank-line separated:
 *
 *   worktree D:/Repos/Backend
 *   HEAD 1111...
 *   branch refs/heads/main            (or `detached`, or `bare`)
 *   prunable gitdir file points to non-existent location      (only when git sees the folder is gone)
 *
 * The first block is the repository's own working tree. Git writes forward slashes on Windows, so every path is
 * resolved to the platform's form.
 */
const path = require('node:path');

function parseWorktrees(text) {
  const rows = [];
  for (const block of String(text).split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter(Boolean);
    const first = lines.find((l) => l.startsWith('worktree '));
    if (!first) continue;
    const row = { path: path.resolve(first.slice('worktree '.length)), branch: null, main: false, bare: false, prunable: false };
    for (const line of lines) {
      if (line.startsWith('branch ')) row.branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
      else if (line === 'bare') row.bare = true;
      else if (line.startsWith('prunable')) row.prunable = true;
    }
    rows.push(row);
  }
  if (rows.length) rows[0].main = true;
  return rows;
}

module.exports = { parseWorktrees };
