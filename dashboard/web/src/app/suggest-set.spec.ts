import { describe, expect, it } from 'vitest';
import { applyProposal, createSuggestQueue } from './suggest-set';

describe('applyProposal', () => {
  it('returns the proposed rules unchanged, including an exclude', () => {
    const rules = [{ type: 'category', value: 'development' }, { type: 'skill', value: 'orcaflex-spec-audit', exclude: true }] as const;
    const proposal = { rules: rules.map(r => ({ ...r })), cut: ['a'], skippedCategories: ['b'] };
    expect(applyProposal(proposal)).toEqual(rules);
    expect(applyProposal(proposal)?.[1].exclude).toBe(true);
  });

  it('returns null for no proposal, so the editor keeps its rules', () => {
    expect(applyProposal(null)).toBeNull();
  });
});

describe('createSuggestQueue', () => {
  function setup() {
    let list: string[] = [];
    const calls: { prefer: string[]; resolve: (v: string) => void; reject: () => void }[] = [];
    const log = { busy: [] as boolean[], results: [] as string[], errors: 0 };
    const queue = createSuggestQueue<string>({
      read: prefer => new Promise<string>((resolve, reject) => calls.push({ prefer, resolve, reject: () => reject(new Error('503')) })),
      current: () => list,
      onBusy: b => log.busy.push(b),
      onResult: r => log.results.push(r),
      onError: () => { log.errors++; },
    });
    const choose = (next: string[]) => { list = next; queue.request(); };
    const tick = () => new Promise(r => setTimeout(r, 0));
    return { queue, calls, log, choose, tick };
  }

  it('sends one read at a time, and one follow-up for the latest list, applying only that result', async () => {
    const { calls, log, choose, tick } = setup();
    choose(['a']);
    choose(['a', 'b']);
    choose(['a', 'b', 'c']);
    expect(calls.map(c => c.prefer)).toEqual([['a']]);
    calls[0].resolve('scan-a');
    await tick();
    expect(log.results).toEqual([]);
    expect(calls.map(c => c.prefer)).toEqual([['a'], ['a', 'b', 'c']]);
    calls[1].resolve('scan-abc');
    await tick();
    expect(log.results).toEqual(['scan-abc']);
    expect(log.errors).toBe(0);
    expect(log.busy.at(-1)).toBe(false);
  });

  it('does not leave a failure for an overlapped read in place of the finished scan', async () => {
    const { calls, log, choose, tick } = setup();
    choose(['a']);
    choose(['a', 'b']);
    calls[0].reject();
    await tick();
    expect(log.errors).toBe(0);
    expect(calls).toHaveLength(2);
    calls[1].resolve('scan-ab');
    await tick();
    expect(log.results).toEqual(['scan-ab']);
    expect(log.errors).toBe(0);
  });

  it('applies the result when the list is back to the one it was asked for, with no follow-up', async () => {
    const { calls, log, choose, tick } = setup();
    choose(['a']);
    choose([]);
    choose(['a']);
    calls[0].resolve('scan-a');
    await tick();
    expect(log.results).toEqual(['scan-a']);
    expect(calls).toHaveLength(1);
  });

  it('shows a genuine failure for the list showing now', async () => {
    const { calls, log, choose, tick } = setup();
    choose(['a']);
    calls[0].reject();
    await tick();
    expect(log.errors).toBe(1);
    expect(log.results).toEqual([]);
    expect(log.busy.at(-1)).toBe(false);
  });

  it('drops a read in flight after reset, and does not ask again unless asked', async () => {
    const { queue, calls, log, choose, tick } = setup();
    choose(['a']);
    queue.reset();
    calls[0].resolve('old-set');
    await tick();
    expect(log.results).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(log.busy.at(-1)).toBe(false);
  });

  it('queues a request made after reset behind the read in flight and applies only that one', async () => {
    const { queue, calls, log, choose, tick } = setup();
    choose(['a']);
    queue.reset();
    choose(['z']);
    expect(calls).toHaveLength(1);
    calls[0].resolve('old-set');
    await tick();
    expect(log.results).toEqual([]);
    expect(calls.map(c => c.prefer)).toEqual([['a'], ['z']]);
    calls[1].resolve('scan-z');
    await tick();
    expect(log.results).toEqual(['scan-z']);
    expect(log.busy.at(-1)).toBe(false);
  });
});