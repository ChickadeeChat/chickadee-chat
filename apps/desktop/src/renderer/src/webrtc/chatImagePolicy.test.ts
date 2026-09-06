import { describe, expect, it } from 'vitest';
import { MAX_CHAT_IMAGE_FETCHES_PER_PEER, planChatImageFetches, type PendingImage } from './chatImagePolicy';

const img = (hash: string, fromUserId: string, sizeBytes = 1000): PendingImage => ({
  hash,
  mime: 'image/webp',
  sizeBytes,
  fromUserId,
});

const peers = (...pairs: [string, string][]): Map<string, string> => new Map(pairs);

describe('planChatImageFetches', () => {
  it('groups by sender and addresses the request to their session id', () => {
    const { requests, unreachable } = planChatImageFetches(
      [img('a', 'u1'), img('b', 'u2'), img('c', 'u1')],
      peers(['u1', 'sess-1'], ['u2', 'sess-2']),
    );
    expect(unreachable).toEqual([]);
    expect(requests).toHaveLength(2);
    const first = requests.find((r) => r.toUserId === 'u1');
    expect(first?.toPeerId).toBe('sess-1');
    expect(first?.images.map((i) => i.hash)).toEqual(['a', 'c']);
  });

  it('de-duplicates a hash shared by two messages, keeping the first', () => {
    const { requests } = planChatImageFetches(
      [img('a', 'u1'), img('a', 'u2')],
      peers(['u1', 'sess-1'], ['u2', 'sess-2']),
    );
    expect(requests).toHaveLength(1);
    expect(requests[0].toUserId).toBe('u1');
  });

  it('batches one sender at the per-request cap', () => {
    const many = Array.from({ length: 19 }, (_, i) => img(`h${i}`, 'u1'));
    const { requests } = planChatImageFetches(many, peers(['u1', 'sess-1']));
    expect(requests.map((r) => r.images.length)).toEqual([8, 8, 3]);
    expect(requests.every((r) => r.toPeerId === 'sess-1')).toBe(true);
  });

  // The bug this guards: silently dropping these leaves their rows spinning
  // forever, because nothing else can ever settle them.
  it('reports an offline sender as unreachable rather than dropping it', () => {
    const { requests, unreachable } = planChatImageFetches(
      [img('a', 'gone'), img('b', 'u1')],
      peers(['u1', 'sess-1']),
    );
    expect(unreachable).toEqual(['a']);
    expect(requests).toHaveLength(1);
    expect(requests[0].images.map((i) => i.hash)).toEqual(['b']);
  });

  it('reports every hash as unreachable when nobody is present', () => {
    const { requests, unreachable } = planChatImageFetches([img('a', 'u1'), img('b', 'u2')], peers());
    expect(requests).toEqual([]);
    expect(unreachable).toEqual(['a', 'b']);
  });

  it('charges the budget against the STABLE userId, so a reconnect cannot reset it', () => {
    const spent = new Map([['u1', MAX_CHAT_IMAGE_FETCHES_PER_PEER]]);
    // A fresh session id for the same person must not buy a new budget.
    const { requests, unreachable } = planChatImageFetches([img('a', 'u1')], peers(['u1', 'sess-new']), spent);
    expect(requests).toEqual([]);
    expect(unreachable).toEqual(['a']);
  });

  it('does not let an over-budget sender block a different one', () => {
    const spent = new Map([['u1', MAX_CHAT_IMAGE_FETCHES_PER_PEER]]);
    const { requests, unreachable } = planChatImageFetches(
      [img('a', 'u1'), img('b', 'u2')],
      peers(['u1', 'sess-1'], ['u2', 'sess-2']),
      spent,
    );
    expect(unreachable).toEqual(['a']);
    expect(requests.map((r) => r.toUserId)).toEqual(['u2']);
  });

  it('still plans for a sender just under budget', () => {
    const spent = new Map([['u1', MAX_CHAT_IMAGE_FETCHES_PER_PEER - 1]]);
    expect(planChatImageFetches([img('a', 'u1')], peers(['u1', 'sess-1']), spent).requests).toHaveLength(1);
  });

  it('plans nothing for an empty queue', () => {
    expect(planChatImageFetches([], peers(['u1', 'sess-1']))).toEqual({ requests: [], unreachable: [] });
  });
});
