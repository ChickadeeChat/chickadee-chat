import { describe, expect, it } from 'vitest';
import type { ChatImageMeta, ChatReplay } from '@chickadee/shared';
import { MAX_MESSAGES, type ChatMessage } from './chatTypes';
import { mergeChatMessages, replayToMessage } from './chatMerge';

const msg = (id: string, at: number, fields: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  userId: 'u-ada',
  senderName: 'Ada',
  text: id,
  at,
  self: false,
  ...fields,
});

describe('mergeChatMessages', () => {
  it('keeps the first copy of a repeated id', () => {
    const merged = mergeChatMessages([msg('m1', 1, { text: 'saved' })], [msg('m1', 1, { text: 'live' }), msg('m2', 2)]);
    expect(merged.map((m) => [m.id, m.text])).toEqual([['m1', 'saved'], ['m2', 'm2']]);
  });

  it('orders by time when a restore interleaves with a replay', () => {
    const replayed = [msg('r1', 10), msg('r2', 30)];
    const restored = [msg('d1', 5), msg('d2', 20)];
    expect(mergeChatMessages(restored, replayed).map((m) => m.id)).toEqual(['d1', 'r1', 'd2', 'r2']);
    expect(mergeChatMessages(replayed, restored).map((m) => m.id)).toEqual(['d1', 'r1', 'd2', 'r2']);
  });

  it('keeps the given order for equal stamps', () => {
    expect(mergeChatMessages([msg('a', 1)], [msg('b', 1)]).map((m) => m.id)).toEqual(['a', 'b']);
  });

  it('caps at the newest MAX_MESSAGES', () => {
    const many = Array.from({ length: MAX_MESSAGES + 5 }, (_, i) => msg(`m${i}`, i));
    const merged = mergeChatMessages(many, []);
    expect(merged).toHaveLength(MAX_MESSAGES);
    expect(merged[0]!.id).toBe('m5');
  });
});

describe('replayToMessage', () => {
  const image: ChatImageMeta = { hash: 'a'.repeat(64), mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 };
  const replay: ChatReplay = { userId: 'u-ada', mid: 'm1', name: 'Ada', box: 'sealed', ago: 4000 };

  it('stamps the arrival time from its age and omits absent optionals', () => {
    expect(replayToMessage(replay, { text: 'hi' }, 'u-me', 10_000)).toEqual({
      id: 'm1',
      userId: 'u-ada',
      senderName: 'Ada',
      text: 'hi',
      at: 6000,
      self: false,
    });
  });

  it('carries a reply target and an image, and flags our own', () => {
    const m = replayToMessage({ ...replay, userId: 'u-me' }, { text: 'hi', replyTo: 'm0', image }, 'u-me', 10_000);
    expect(m).toMatchObject({ self: true, replyTo: 'm0', image });
  });
});
