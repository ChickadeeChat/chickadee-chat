import { describe, expect, it } from 'vitest';
import { MAX_MESSAGES, type ChatMessage } from './chatTypes';
import type { ChatBody } from '@chickadee/shared';
import { mergeChatMessages, reviseBody, reviseMessage } from './chatMerge';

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

  it('lets the higher rev supply the content while the first copy keeps its time', () => {
    const merged = mergeChatMessages([msg('m1', 1, { text: 'old' })], [msg('m1', 9, { text: 'new', rev: 1 })]);
    expect(merged).toEqual([msg('m1', 1, { text: 'new', rev: 1 })]);
    const reversed = mergeChatMessages([msg('m1', 9, { text: 'new', rev: 1 })], [msg('m1', 1, { text: 'old' })]);
    expect(reversed).toEqual([msg('m1', 9, { text: 'new', rev: 1 })]);
  });

  it('keeps the same object for equal revs, and a tombstone over its original either way', () => {
    const first = msg('m1', 1);
    expect(mergeChatMessages([first], [msg('m1', 2)])[0]).toBe(first);
    const gone = msg('m1', 4, { text: '', rev: 1, deleted: true });
    const original = msg('m1', 1, { replyTo: 'r0' });
    const merged = mergeChatMessages([original], [gone])[0]!;
    expect(merged).toMatchObject({ at: 1, deleted: true, text: '', rev: 1 });
    expect(merged.replyTo).toBeUndefined();
    expect(mergeChatMessages([gone], [original])[0]).toBe(gone);
  });

  it("never lets another user's tombstone hide a line, whichever lands first", () => {
    const forged = msg('m1', 4, { userId: 'u-eve', text: '', rev: 1, deleted: true });
    const original = msg('m1', 1);
    expect(mergeChatMessages([forged], [original])[0]).toBe(original);
    expect(mergeChatMessages([original], [forged])[0]).toBe(original);
  });
});

describe('reviseMessage', () => {
  const IMG = { hash: 'a'.repeat(64), mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 } as const;
  const held = msg('m1', 5, { text: 'old', replyTo: 'r0', image: IMG, mentioned: true });
  const edit = (text: string, rev: number): ChatBody => ({ text, rev });

  it('ignores another user, a lower or equal rev, a deleted held message and a body without rev', () => {
    expect(reviseMessage(held, 'u-eve', edit('x', 1), 'Me', [])).toBeNull();
    expect(reviseMessage({ ...held, rev: 2 }, 'u-ada', edit('x', 2), 'Me', [])).toBeNull();
    expect(reviseMessage({ ...held, rev: 2 }, 'u-ada', edit('x', 1), 'Me', [])).toBeNull();
    expect(reviseMessage({ ...held, deleted: true, rev: 1 }, 'u-ada', edit('x', 2), 'Me', [])).toBeNull();
    expect(reviseMessage(held, 'u-ada', { text: 'x' }, 'Me', [])).toBeNull();
  });

  it('takes only the text of an edit, keeping reply, image and time, and recomputes the mention', () => {
    const plain = reviseMessage(held, 'u-ada', edit('hello', 1), 'Me', ['Me'])!;
    expect(plain).toMatchObject({ text: 'hello', rev: 1, replyTo: 'r0', image: IMG, at: 5 });
    expect(plain.mentioned).toBeUndefined();
    expect(reviseMessage(held, 'u-ada', edit('hi @Me', 1), 'Me', ['Me'])).toMatchObject({ text: 'hi @Me', mentioned: true });
  });

  it('turns a delete into a tombstone with no reply, image or mention', () => {
    const gone = reviseMessage(held, 'u-ada', { text: '', rev: 1, deleted: true }, 'Me', [])!;
    expect(gone).toEqual({ id: 'm1', userId: 'u-ada', senderName: 'Ada', text: '', at: 5, self: false, rev: 1, deleted: true });
  });
});

describe('a roll', () => {
  const roll = msg('r1', 5, { text: '🎲 rolled 1d6: 4', roll: { spec: { count: 1, sides: 6, modifier: 0 }, values: [4] } });

  it('cannot be revised or deleted', () => {
    expect(reviseMessage(roll, 'u-ada', { text: 'x', rev: 1 }, 'Me', [])).toBeNull();
    expect(reviseMessage(roll, 'u-ada', { text: '', rev: 1, deleted: true }, 'Me', [])).toBeNull();
  });

  it('wins a merge in either order, over an edit or a tombstone of the same id', () => {
    const edited = msg('r1', 5, { text: 'forged', rev: 1 });
    const gone = msg('r1', 5, { text: '', rev: 2, deleted: true });
    for (const other of [edited, gone]) {
      expect(mergeChatMessages([roll], [other])[0]).toBe(roll);
      expect(mergeChatMessages([other], [roll])[0]).toBe(roll);
    }
    expect(mergeChatMessages([roll], [{ ...roll }])[0]).toBe(roll);
  });
});

describe('reviseBody', () => {
  const held = msg('m1', 5, { text: 'old', replyTo: 'r0', rev: 2 });

  it('bumps the rev and keeps the reply of an edit', () => {
    expect(reviseBody(held, ' new ')).toEqual({ text: 'new', replyTo: 'r0', rev: 3 });
  });

  it('refuses an empty edit of an image-less message, an unchanged text and a deleted message', () => {
    expect(reviseBody(held, '  ')).toBeNull();
    expect(reviseBody(held, 'old')).toBeNull();
    expect(reviseBody({ ...held, deleted: true }, 'x')).toBeNull();
  });

  it('seals a delete as an empty body', () => {
    expect(reviseBody(held, null)).toEqual({ text: '', rev: 3, deleted: true });
  });
});
