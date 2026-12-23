import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { hasVoted, setVote, watchVote } from './votes';

function answer(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(body, { status })));
}

beforeEach(() => {
  fakeBrowser.reset();
  vi.stubGlobal('chrome', fakeBrowser);
});

describe('setVote', () => {
  it.each([429, 502])('shows the server reference for a refused vote with status %s', async (status) => {
    answer({ error: 'REFUSED', requestId: 'vote-123' }, status);
    const outcome = await setVote('netflix', true);
    expect(outcome.ok === false && outcome.message).toContain('Reference: vote-123');
    if (status === 502) expect(outcome.ok === false && outcome.message).toContain('(502)');
    expect(await hasVoted('netflix')).toBe(false);
  });

  it('remembers a vote and returns the new count', async () => {
    answer({ success: true, voteCount: 12 });
    expect(await setVote('netflix', true)).toEqual({ ok: true, voted: true, voteCount: 12 });
    expect(await hasVoted('netflix')).toBe(true);
  });

  it('forgets a withdrawn vote', async () => {
    answer({ success: true, voteCount: 11 });
    await setVote('netflix', true);
    answer({ success: true, voteCount: 10 });
    expect(await setVote('netflix', false)).toEqual({ ok: true, voted: false, voteCount: 10 });
    expect(await hasVoted('netflix')).toBe(false);
  });

  it('catches up when this network already voted, from the site or another browser', async () => {
    answer({ error: 'ALREADY_VOTED', message: 'Already voted' }, 400);
    expect(await setVote('netflix', true)).toEqual({ ok: true, voted: true, voteCount: null });
    expect(await hasVoted('netflix')).toBe(true);
  });

  it('catches up when there was no vote to withdraw', async () => {
    answer({ error: 'NO_VOTE_FOUND', message: 'No vote' }, 400);
    expect(await setVote('netflix', false)).toEqual({ ok: true, voted: false, voteCount: null });
  });

  it('explains a rate limit and remembers nothing', async () => {
    answer({ error: 'RATE_LIMITED', message: 'Too many' }, 429);
    expect(await setVote('netflix', true)).toEqual({
      ok: false,
      message: 'Too many votes from this network. Try again later.',
    });
    expect(await hasVoted('netflix')).toBe(false);
  });
});

describe('unavailable vote storage', () => {
  it('does not turn a completed vote into a failed or stuck operation', async () => {
    vi.spyOn(chrome.storage.local, 'set').mockRejectedValueOnce(new Error('quota'));
    answer({ voteCount: 8 });
    expect(await setVote('storage-failure', true)).toEqual({ ok: true, voted: true, voteCount: 8 });
  });
});

it('preserves concurrent votes for different services and updates other windows', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(Response.json({ voteCount: 5 }))),
  );
  const changed = vi.fn();
  const stop = watchVote('one', changed);
  await Promise.all([setVote('one', true), setVote('two', true)]);
  expect(await hasVoted('one')).toBe(true);
  expect(await hasVoted('two')).toBe(true);
  expect(changed).toHaveBeenCalledWith(true);
  stop();
});

describe('the local hint', () => {
  it('assumes no vote when storage cannot be read', async () => {
    vi.spyOn(chrome.storage.local, 'get').mockRejectedValueOnce(new Error('unavailable'));
    expect(await hasVoted('netflix')).toBe(false);
  });
});

describe('a vote the API refuses', () => {
  it("shows the API's reason and changes nothing locally", async () => {
    answer({ error: 'SERVICE_UNAVAILABLE', message: 'Voting is paused' }, 503);
    expect(await setVote('netflix', true)).toEqual({ ok: false, message: 'Voting is paused' });
    expect(await hasVoted('netflix')).toBe(false);
  });

  it('warns that a vote lost on the network may still have arrived', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('offline')));
    const outcome = await setVote('netflix', true);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.message).toMatch(/may have arrived/);
    expect(await hasVoted('netflix')).toBe(false);
  });
});
