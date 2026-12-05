import { describe, expect, it } from 'vitest';
import { hasOtherWorktreeFolder } from './agent-status';

describe('hasOtherWorktreeFolder', () => {
  it('is true when more than one worktree has a folder for that agent', () => {
    expect(hasOtherWorktreeFolder({ codex: 2, claude: 1 }, 'codex')).toBe(true);
  });

  it('is false when only this worktree has a folder for that agent, however many worktrees there are', () => {
    expect(hasOtherWorktreeFolder({ codex: 1, claude: 3 }, 'codex')).toBe(false);
  });

  it('is false for an agent no worktree has a folder for, and when there is no report', () => {
    expect(hasOtherWorktreeFolder({ claude: 3 }, 'codex')).toBe(false);
    expect(hasOtherWorktreeFolder(null, 'codex')).toBe(false);
    expect(hasOtherWorktreeFolder(undefined, 'codex')).toBe(false);
  });
});
