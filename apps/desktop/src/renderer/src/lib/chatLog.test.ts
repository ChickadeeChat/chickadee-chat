import { describe, expect, it } from 'vitest';
import { MAX_MESSAGES, type ChatMessage } from './chatTypes';
import type { ChatBody } from '@chickadee/shared';
import { MAX_CHAT_REV } from '@chickadee/shared';
import { arrive, enterSeen, forget, leaveSeen, mergeChatMessages, mergeLog, readLog, revisable, reviseBody, reviseLog, reviseMessage, type LogRecord } from './chatLog';
import { whisperLogKey } from './whisper';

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

  it("never lets another user's tombstone hide a held line", () => {
    const forged = msg('m1', 4, { userId: 'u-eve', text: '', rev: 1, deleted: true });
    const original = msg('m1', 1);
    expect(mergeChatMessages([original], [forged])[0]).toBe(original);
  });

  it("keeps a tombstone over another user's line reusing its id", () => {
    const tomb = msg('m1', 1, { text: '', rev: 1, deleted: true });
    const reuse = msg('m1', 5, { userId: 'u-eve', text: 'not what Ada said' });
    expect(mergeChatMessages([tomb], [reuse])[0]).toBe(tomb);
  });
});

describe('reviseMessage', () => {
  const IMG = { hash: 'a'.repeat(64), mime: 'image/webp', width: 1, height: 1, sizeBytes: 1 } as const;
  const held = msg('m1', 5, { text: 'old', replyTo: 'r0', image: IMG });
  const edit = (text: string, rev: number): ChatBody => ({ text, rev });

  it('ignores another user, a lower or equal rev, a deleted held message and a body without rev', () => {
    expect(reviseMessage(held, 'u-eve', edit('x', 1))).toBeNull();
    expect(reviseMessage({ ...held, rev: 2 }, 'u-ada', edit('x', 2))).toBeNull();
    expect(reviseMessage({ ...held, rev: 2 }, 'u-ada', edit('x', 1))).toBeNull();
    expect(reviseMessage({ ...held, deleted: true, rev: 1 }, 'u-ada', edit('x', 2))).toBeNull();
    expect(reviseMessage(held, 'u-ada', { text: 'x' })).toBeNull();
  });

  it('takes only the text of an edit, keeping reply, image and time', () => {
    const plain = reviseMessage(held, 'u-ada', edit('hello', 1))!;
    expect(plain).toMatchObject({ text: 'hello', rev: 1, replyTo: 'r0', image: IMG, at: 5 });
  });

  it('turns a delete into a tombstone with no reply or image', () => {
    const gone = reviseMessage(held, 'u-ada', { text: '', rev: 1, deleted: true })!;
    expect(gone).toEqual({ id: 'm1', userId: 'u-ada', senderName: 'Ada', text: '', at: 5, self: false, rev: 1, deleted: true });
  });
});

describe('a roll', () => {
  const roll = msg('r1', 5, { text: '🎲 rolled 1d6: 4', roll: { spec: { count: 1, sides: 6, modifier: 0 }, values: [4] } });

  it('cannot be revised or deleted', () => {
    expect(reviseMessage(roll, 'u-ada', { text: 'x', rev: 1 })).toBeNull();
    expect(reviseMessage(roll, 'u-ada', { text: '', rev: 1, deleted: true })).toBeNull();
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

describe('revisable', () => {
  const mine = msg('m1', 5, { self: true });

  it('is our own message that is not deleted, not a roll and below the edit cap', () => {
    expect(revisable(mine)).toBe(true);
    expect(revisable({ ...mine, self: false })).toBe(false);
    expect(revisable({ ...mine, deleted: true })).toBe(false);
    expect(revisable({ ...mine, roll: { spec: { count: 1, sides: 20, modifier: 0 }, values: [7] } })).toBe(false);
    expect(revisable({ ...mine, rev: MAX_CHAT_REV - 1 })).toBe(true);
    expect(revisable({ ...mine, rev: MAX_CHAT_REV })).toBe(false);
  });
});

describe('reviseBody', () => {
  const held = msg('m1', 5, { text: 'old', replyTo: 'r0', rev: 2, self: true });

  it('refuses a message revisable refuses, a roll and another member\'s line included', () => {
    expect(reviseBody({ ...held, self: false }, 'x')).toBeNull();
    expect(reviseBody({ ...held, roll: { spec: { count: 1, sides: 6, modifier: 0 }, values: [3] } }, null)).toBeNull();
  });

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

const THREAD = whisperLogKey('["u-ada"]');
const log = (messages: ChatMessage[], unread: string[] = []): LogRecord[string] => ({ messages, unread });
const gone = { text: '', rev: 1, deleted: true } as const;

describe('arrive', () => {
  it('appends the line and counts its id unread only when asked', () => {
    const one = arrive({}, 'room', msg('a', 1), true, 0);
    expect(one['room']).toEqual(log([msg('a', 1)], ['a']));
    expect(arrive(one, 'room', msg('b', 2), false, 0)['room']).toEqual(log([msg('a', 1), msg('b', 2)], ['a']));
  });

  it('drops a second copy of a held id, from another user or the author, and counts nothing', () => {
    const one = arrive({}, 'room', msg('a', 1), true, 0);
    const forged = arrive(one, 'room', msg('a', 2, { userId: 'u-eve', text: 'forged' }), true, 0);
    expect(forged['room']).toEqual(log([msg('a', 1)], ['a']));
    expect(arrive(one, 'room', msg('a', 2, { text: 'again' }), true, 0)['room']).toEqual(log([msg('a', 1)], ['a']));
  });

  it('takes the ids of messages the cap drops out of unread', () => {
    const full = { room: log(Array.from({ length: MAX_MESSAGES }, (_, i) => msg(`m${i}`, i + 1)), ['m0', 'm1', 'm5']) };
    expect(arrive(full, 'room', msg('new', MAX_MESSAGES + 1), true, 0)['room']!.unread).toEqual(['m1', 'm5', 'new']);
  });
});

describe('mergeLog', () => {
  it('takes the ids of messages the cap drops out of unread', () => {
    const full = { room: log(Array.from({ length: MAX_MESSAGES }, (_, i) => msg(`m${i}`, i + 10)), ['m0', 'm9']) };
    expect(mergeLog(full, 'room', [msg('old', 1)])['room']!.unread).toEqual(['m0', 'm9']);
    expect(mergeLog(full, 'room', [msg('new', 5000)])['room']!.unread).toEqual(['m9']);
  });

  it('takes the id of an unread line a replayed or restored tombstone deletes out of unread', () => {
    const all = { room: log([msg('m1', 1), msg('m2', 2)], ['m1', 'm2']) };
    expect(mergeLog(all, 'room', [msg('m1', 1, { text: '', rev: 1, deleted: true })])['room']!.unread).toEqual(['m2']);
  });
});

describe('reviseLog', () => {
  const held = { room: log([msg('a', 1)]) };

  it('ignores an edit by another user and returns the record itself', () => {
    expect(reviseLog(held, 'room', 'a', 'u-eve', { text: 'x', rev: 1 })).toBe(held);
  });

  it('drops an edit or a delete of an unknown id, minting no log', () => {
    expect(reviseLog({}, 'room', 'ghost', 'u-ada', { text: 'x', rev: 1 })).toEqual({});
    expect(reviseLog({}, THREAD, 'ghost', 'u-ada', gone)).toEqual({});
    expect(reviseLog(held, 'room', 'ghost', 'u-ada', gone)).toBe(held);
  });

  it('drops a replayed tombstone of an unknown id, but keeps a restored one', () => {
    expect(mergeLog({}, 'room', [msg('a', 1, gone)], { unseen: false, full: false })['room']!.messages).toEqual([]);
    expect(mergeLog({}, 'room', [msg('a', 1, gone)])['room']!.messages).toEqual([msg('a', 1, gone)]);
  });

  it('keeps unread through an edit, and a delete for everyone takes the id out of it', () => {
    const unread = { room: log([msg('a', 1), msg('b', 2)], ['a', 'b']) };
    expect(reviseLog(unread, 'room', 'a', 'u-ada', { text: 'x', rev: 1 })['room']!.unread).toEqual(['a', 'b']);
    expect(reviseLog(unread, 'room', 'a', 'u-ada', gone)['room']!.unread).toEqual(['b']);
  });

  it("never lets another user's deletes of unknown ids push a real line out of the log", () => {
    let all: LogRecord = { room: log([msg('a', 1)]) };
    for (let i = 0; i < MAX_MESSAGES; i++) all = reviseLog(all, 'room', `ghost${i}`, 'u-eve', gone);
    expect(all['room']!.messages.map((m) => m.id)).toContain('a');
  });

  it('keeps a deleted line deleted after its tombstone leaves the log', () => {
    const line = (id: string, at: number): ChatMessage => ({ id, userId: 'user-ada', senderName: 'Ada', text: id, at, self: false });
    let all: LogRecord = arrive({}, 'room', line('secret', 1), false, 1);
    all = reviseLog(all, 'room', 'secret', 'user-ada', { text: '', rev: 1, deleted: true });
    for (let i = 0; i < MAX_MESSAGES; i++) all = arrive(all, 'room', line(`m${i}`, 2 + i), false, 2 + i);
    const now = 2 + MAX_MESSAGES;
    all = arrive(all, 'room', line('secret', now), false, now);
    expect(all.room!.messages.some((m) => m.id === 'secret' && !m.deleted)).toBe(false);
  });
  it('refuses a deleted id the cap dropped when a replay brings it back too', () => {
    const line = (id: string, at: number): ChatMessage => ({ id, userId: 'user-ada', senderName: 'Ada', text: id, at, self: false });
    let all: LogRecord = arrive({}, 'room', line('secret', 1), false, 1);
    all = reviseLog(all, 'room', 'secret', 'user-ada', { text: '', rev: 1, deleted: true });
    for (let i = 0; i < MAX_MESSAGES; i++) all = arrive(all, 'room', line(`m${i}`, 2 + i), false, 2 + i);
    all = mergeLog(all, 'room', [line('secret', 3 + MAX_MESSAGES)], { unseen: true, full: false });
    expect(all.room!.messages.some((m) => m.id === 'secret')).toBe(false);
    expect(all.room!.unread).toEqual([]);
  });

});

describe('readLog', () => {
  const shown = (id: string, shownIn: string, at = 1): ChatMessage => msg(id, at, { shownIn });

  it('reads the key and a whisper thread whose unread lines all previewed there', () => {
    const all = { room: log([msg('a', 1)], ['a']), [THREAD]: log([shown('w', 'room')], ['w']) };
    expect(readLog(all, 'room')).toEqual({ room: log([msg('a', 1)]), [THREAD]: log([shown('w', 'room')]) });
  });

  it('keeps a thread with an unread line previewed elsewhere or nowhere', () => {
    const all = { room: log([]), [THREAD]: log([shown('w', 'other'), shown('x', 'room', 2)], ['w', 'x']) };
    expect(readLog(all, 'room')).toBe(all);
    const nowhere = { [THREAD]: log([msg('w', 1)], ['w']) };
    expect(readLog(nowhere, 'room')).toBe(nowhere);
  });

  it('is no longer blocked by a line previewed elsewhere once it is deleted', () => {
    const all = { [THREAD]: log([shown('w', 'other'), shown('x', 'room', 2)], ['w', 'x']) };
    const tomb = reviseLog(all, THREAD, 'w', 'u-ada', gone);
    expect(readLog(tomb, 'room')[THREAD]!.unread).toEqual([]);
  });
});

describe('forget', () => {
  it('drops the id from every log holding it and from unread, and is a no-op without one', () => {
    const all = { a: log([msg('x', 1), msg('y', 2)], ['x', 'y']), b: log([msg('x', 1)], ['x']), c: log([msg('y', 2)], ['y']) };
    const out = forget(all, 'x');
    expect(out['a']).toEqual(log([msg('y', 2)], ['y']));
    expect(out['b']).toEqual(log([]));
    expect(out['c']).toBe(all.c);
    expect(forget(all, 'nope')).toBe(all);
  });
});

describe('seen-time and the New divider', () => {
  const seenLog = (messages: ChatMessage[], seenAt?: number): LogRecord => ({ room: { messages, unread: [], ...(seenAt !== undefined ? { seenAt } : {}) } });

  it('enterSeen marks the first line from someone else newer than seenAt, with an older line above it', () => {
    const all = seenLog([msg('a', 1), msg('b', 6), msg('c', 7)], 5);
    expect(enterSeen(all, 'room')['room']!.newFrom).toBe('b');
  });

  it('enterSeen marks nothing when no older line sits above, or without a seenAt', () => {
    expect(enterSeen(seenLog([msg('b', 6)], 5), 'room')['room']!.newFrom ?? null).toBeNull();
    expect(enterSeen(seenLog([msg('a', 1), msg('b', 6)]), 'room')['room']!.newFrom ?? null).toBeNull();
    expect(enterSeen(seenLog([msg('a', 1, gone), msg('b', 6)], 5), 'room')['room']!.newFrom ?? null).toBeNull();
  });

  it('enterSeen skips own and deleted lines', () => {
    const all = seenLog([msg('a', 1), msg('s', 6, { self: true }), msg('d', 7, gone), msg('c', 8)], 5);
    expect(enterSeen(all, 'room')['room']!.newFrom).toBe('c');
  });

  it('enterSeen clears a stale divider, and is the same reference when nothing changes', () => {
    const marked = enterSeen(seenLog([msg('a', 1), msg('b', 6)], 5), 'room');
    expect(enterSeen(marked, 'room')).toBe(marked);
    const stale = { room: { ...marked['room']!, seenAt: 9 } };
    expect(enterSeen(stale, 'room')['room']!.newFrom).toBeNull();
    const plain = seenLog([msg('a', 1)]);
    expect(enterSeen(plain, 'room')).toBe(plain);
    expect(enterSeen(plain, 'other')).toBe(plain);
  });

  // U2: the panel filters tombstones out of every view, so a divider on one draws nowhere.
  it('moves the divider off a line its author then deletes, onto the next new line', () => {
    const marked = enterSeen(seenLog([msg('a', 1), msg('b', 6), msg('c', 7)], 5), 'room');
    expect(marked['room']!.newFrom).toBe('b');
    const deleted = reviseLog(marked, 'room', 'b', 'u-ada', { text: '', rev: 1, deleted: true });
    expect(deleted['room']!.messages.find((m) => m.id === 'b')!.deleted).toBe(true);
    expect(deleted['room']!.newFrom).toBe('c');
  });

  it('leaveSeen stamps the time and keeps newFrom; an absent key is the same reference', () => {
    const marked = enterSeen(seenLog([msg('a', 1), msg('b', 6)], 5), 'room');
    expect(leaveSeen(marked, 'room', 50)['room']).toMatchObject({ seenAt: 50, newFrom: 'b' });
    expect(leaveSeen(marked, 'other', 50)).toBe(marked);
  });

  it('arrive of our own line stamps seenAt and drops the divider; another line leaves both', () => {
    const marked = enterSeen(seenLog([msg('a', 1), msg('b', 6)], 5), 'room');
    expect(arrive(marked, 'room', msg('s', 9, { self: true }), false, 40)['room']).toMatchObject({ seenAt: 40, newFrom: null });
    expect(arrive(marked, 'room', msg('c', 9), false, 40)['room']).toMatchObject({ seenAt: 5, newFrom: 'b' });
  });

  it("a replay counts unread for others' lines newer than seenAt that are not held", () => {
    const all = seenLog([msg('held', 8)], 5);
    const incoming = [msg('held', 8), msg('old', 3), msg('new', 9), msg('mine', 10, { self: true }), msg('del', 11, gone)];
    expect(mergeLog(all, 'room', incoming, { unseen: true, full: false })['room']!.unread).toEqual(['new']);
    expect(mergeLog(all, 'room', incoming)['room']!.unread).toEqual([]);
    expect(mergeLog(seenLog([msg('held', 8)]), 'room', incoming, { unseen: true, full: false })['room']!.unread).toEqual([]);
  });

  it('a restore and a replay give the same messages in either order', () => {
    const restored = [msg('d1', 1), msg('d2', 4)];
    const replayed = [msg('d2', 4), msg('r1', 9)];
    const restoreFirst = mergeLog(mergeLog(seenLog([], 5), 'room', restored), 'room', replayed, { unseen: true, full: false })['room']!;
    const replayFirst = mergeLog(mergeLog(seenLog([], 5), 'room', replayed, { unseen: true, full: false }), 'room', restored)['room']!;
    expect(restoreFirst.messages).toEqual(replayFirst.messages);
    expect(restoreFirst.unread).toEqual(['r1']);
  });

  describe('gapBefore', () => {
    const full = { unseen: false, full: true };
    const part = { unseen: false, full: false };
    const marked = (): LogRecord => mergeLog(seenLog([msg('h', 1)]), 'room', [msg('f', 5), msg('g', 6)], full);

    it('a full replay marks its oldest line when it was not held', () => {
      expect(marked()['room']!.gapBefore).toBe('f');
    });

    it('does not when the oldest line is held, or the replay is not full', () => {
      expect(mergeLog(seenLog([msg('f', 5)]), 'room', [msg('f', 5), msg('g', 6)], full)['room']!.gapBefore).toBeUndefined();
      expect(mergeLog(seenLog([msg('h', 1)]), 'room', [msg('f', 5)], part)['room']!.gapBefore).toBeUndefined();
    });

    it('a replay never clears it', () => {
      expect(mergeLog(marked(), 'room', [msg('f', 5)], full)['room']!.gapBefore).toBe('f');
      expect(mergeLog(marked(), 'room', [msg('g', 6)], part)['room']!.gapBefore).toBe('f');
    });

    it('a restore holding the line clears it, one without keeps it', () => {
      expect(mergeLog(marked(), 'room', [msg('f', 5)])['room']!.gapBefore).toBeUndefined();
      expect(mergeLog(marked(), 'room', [msg('x', 0)])['room']!.gapBefore).toBe('f');
    });

    it('moves off a line its author deletes onto the next line shown, and goes when none follows', () => {
      const gone = (all: LogRecord, id: string): LogRecord => reviseLog(all, 'room', id, msg(id, 0).userId, { text: '', rev: 1, deleted: true });
      expect(gone(marked(), 'f')['room']!.gapBefore).toBe('g');
      expect(gone(gone(marked(), 'f'), 'g')['room']).not.toHaveProperty('gapBefore');
    });
  });
});
