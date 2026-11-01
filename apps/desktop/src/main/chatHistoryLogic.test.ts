import { describe, expect, it } from 'vitest';
import {
  MAX_PERSISTED_MESSAGES_PER_ROOM,
  MAX_PERSISTED_ROOMS,
  type ChatLogStore,
  type StoredChatMessage,
  chatLogKey,
  clearRoomLog,
  clearSpaceLogs,
  clearWhisperLogs,
  emptyStore,
  moveSpaceLogs,
  normalizeStore,
  normalizeStoredMessage,
  pruneStore,
  putRoomLog,
  savedLog,
  whisperLogs,
} from './chatHistoryLogic';

const image = {
  hash: 'a'.repeat(64),
  mime: 'image/webp',
  width: 800,
  height: 600,
  sizeBytes: 40_000,
} as const;

const msg = (id: string, over: Partial<StoredChatMessage> = {}): StoredChatMessage => ({
  id,
  userId: 'u1',
  senderName: 'Alice',
  text: `text ${id}`,
  at: 1_000,
  self: false,
  ...over,
});

const fill = (n: number): StoredChatMessage[] =>
  Array.from({ length: n }, (_, i) => msg(`m${i}`));

describe('chatLogKey', () => {
  it('cannot collide across different space/room splits', () => {
    // A NUL join means a roomId containing the separator can't forge another
    // space's key.
    expect(chatLogKey('a', 'b:c')).not.toBe(chatLogKey('a:b', 'c'));
  });
});

describe('normalizeStoredMessage', () => {
  it('accepts a well-formed message and preserves optional fields', () => {
    const m = msg('x', { replyTo: 'y', self: true });
    expect(normalizeStoredMessage(m)).toEqual(m);
  });

  it('drops entries missing required fields', () => {
    expect(normalizeStoredMessage(null)).toBeNull();
    expect(normalizeStoredMessage('nope')).toBeNull();
    expect(normalizeStoredMessage({ ...msg('a'), id: '' })).toBeNull();
    // Empty text drops only when there is no image to carry the message.
    expect(normalizeStoredMessage({ ...msg('a'), text: '' })).toBeNull();
    expect(normalizeStoredMessage({ ...msg('a'), at: Number.NaN })).toBeNull();
    expect(normalizeStoredMessage({ ...msg('a'), at: 'soon' })).toBeNull();
    expect(normalizeStoredMessage({ ...msg('a'), userId: 42 })).toBeNull();
  });

  it('defaults a missing name and normalizes flags to booleans', () => {
    const out = normalizeStoredMessage({ id: 'a', userId: 'u', text: 't', at: 1 })!;
    expect(out.senderName).toBe('');
    expect(out.self).toBe(false);
    expect(out.replyTo).toBeUndefined();
  });

  it('drops a falsy replyTo rather than storing an empty string', () => {
    expect(normalizeStoredMessage({ ...msg('a'), replyTo: '' })!.replyTo).toBeUndefined();
  });

  it('round-trips an image, storing the hash and never the bytes', () => {
    const m = msg('a', { image });
    expect(normalizeStoredMessage(m)).toEqual(m);
  });

  it('keeps an image-only message, whose text is legitimately empty', () => {
    const out = normalizeStoredMessage({ ...msg('a'), text: '', image })!;
    expect(out.text).toBe('');
    expect(out.image).toEqual(image);
  });

  it('drops a malformed image but keeps the message text', () => {
    const out = normalizeStoredMessage({ ...msg('a'), image: { ...image, mime: 'image/png' } })!;
    expect(out.text).toBe('text a');
    expect(out.image).toBeUndefined();
  });

  it('drops a message with neither text nor a usable image', () => {
    expect(normalizeStoredMessage({ ...msg('a'), text: '', image: { hash: 'nope' } })).toBeNull();
    expect(normalizeStoredMessage({ ...msg('a'), text: '' })).toBeNull();
  });
});

describe('revision fields', () => {
  it('keeps a positive integer rev and drops a bad one', () => {
    expect(normalizeStoredMessage(msg('a', { rev: 3 }))!.rev).toBe(3);
    for (const rev of [0, -1, 1.5, '2', Number.NaN]) {
      expect(normalizeStoredMessage({ ...msg('a'), rev })!.rev).toBeUndefined();
    }
  });

  it('keeps an empty deleted tombstone, and only a literal true', () => {
    const out = normalizeStoredMessage({ ...msg('a'), text: '', rev: 1, deleted: true })!;
    expect(out).toMatchObject({ text: '', rev: 1, deleted: true });
    expect(normalizeStoredMessage({ ...msg('a'), text: '', deleted: 'yes' })).toBeNull();
  });
});

describe('roll', () => {
  const roll = { spec: { count: 2, sides: 6, modifier: 1 }, values: [3, 5] };
  const text = '🎲 rolled 2d6+1: 3 + 5 (+1) = 9';

  it('round-trips, keeping verified only when literally true', () => {
    expect(normalizeStoredMessage(msg('r', { text, roll: { ...roll, verified: true } }))).toMatchObject({ text, roll: { ...roll, verified: true } });
    expect(normalizeStoredMessage(msg('r', { text, roll }))!.roll).toEqual(roll);
    expect(normalizeStoredMessage({ ...msg('r', { text }), roll: { ...roll, verified: 1 } })!.roll).toEqual(roll);
  });

  it('drops the whole message for impossible dice', () => {
    expect(normalizeStoredMessage(msg('r', { text, roll: { ...roll, values: [3, 7] } }))).toBeNull();
    expect(normalizeStoredMessage(msg('r', { text, roll: { ...roll, values: [3] } }))).toBeNull();
    expect(normalizeStoredMessage({ ...msg('r', { text }), roll: 5 })).toBeNull();
  });

  it('rebuilds the text from the dice', () => {
    expect(normalizeStoredMessage(msg('r', { text: '🎲 rolled 20d1000: 1000', roll }))!.text).toBe(text);
    expect(normalizeStoredMessage(msg('r', { text: '', roll }))!.text).toBe(text);
  });
});

describe('whisper fields', () => {
  it('keeps a whisper thread, preview log and undelivered list, and drops bad ones', () => {
    expect(normalizeStoredMessage(msg('w1', { thread: 'u2\nu3', shownIn: 'tavern', undelivered: ['u3'] }))).toEqual(
      msg('w1', { thread: 'u2\nu3', shownIn: 'tavern', undelivered: ['u3'] }),
    );
    expect(normalizeStoredMessage({ ...msg('w2'), thread: 7, shownIn: '', undelivered: [] })).toEqual(msg('w2'));
  });

  it("returns only one Space's whisper logs, keyed by thread", () => {
    let s = putRoomLog(emptyStore(), chatLogKey('sp1', '~w:u2'), [msg('a')]);
    s = putRoomLog(s, chatLogKey('sp1', 'tavern'), [msg('b')]);
    s = putRoomLog(s, chatLogKey('sp2', '~w:u2'), [msg('c')]);
    expect(whisperLogs(s, 'sp1')).toEqual({ u2: { messages: [msg('a')] } });
  });

  it("clears every Space's whisper logs and nothing else", () => {
    let s = putRoomLog(emptyStore(), chatLogKey('sp1', '~w:u2'), [msg('a')]);
    s = putRoomLog(s, chatLogKey('sp1', 'tavern'), [msg('b')]);
    s = putRoomLog(s, chatLogKey('sp2', '~w:u2'), [msg('c')]);
    const out = clearWhisperLogs(s);
    expect(out.rooms).toEqual({ [chatLogKey('sp1', 'tavern')]: [msg('b')] });
    expect(out.order).toEqual([chatLogKey('sp1', 'tavern')]);
  });
});

describe('normalizeStore', () => {
  it('returns an empty store for junk', () => {
    expect(normalizeStore(null)).toEqual(emptyStore());
    expect(normalizeStore('nope')).toEqual(emptyStore());
    expect(normalizeStore({})).toEqual(emptyStore());
  });

  it('drops only the bad entries inside an otherwise-valid room', () => {
    const store = normalizeStore({
      rooms: { r1: [msg('good'), { id: '' }, null, msg('also-good')] },
      order: ['r1'],
    });
    expect(store.rooms.r1!.map((m) => m.id)).toEqual(['good', 'also-good']);
  });

  it('caps each room at the per-room limit, keeping the newest', () => {
    const store = normalizeStore({
      rooms: { r1: fill(MAX_PERSISTED_MESSAGES_PER_ROOM + 40) },
      order: ['r1'],
    });
    expect(store.rooms.r1).toHaveLength(MAX_PERSISTED_MESSAGES_PER_ROOM);
    expect(store.rooms.r1!.at(-1)!.id).toBe(`m${MAX_PERSISTED_MESSAGES_PER_ROOM + 39}`);
  });

  it('rebuilds a missing or stale order array', () => {
    const store = normalizeStore({ rooms: { r1: [msg('a')], r2: [msg('b')] }, order: ['gone', 'r2'] });
    expect(store.order).toContain('r1');
    expect(store.order).toContain('r2');
    expect(store.order).not.toContain('gone');
    expect(store.order).toHaveLength(2);
  });

  it('preserves duplicate ids rather than silently dropping a message', () => {
    // Ids are unique by construction, but a log written by an older build can
    // hold collisions. Storage keeps both (dropping one would lose a message);
    // the renderer's restore() is what de-dupes for React keys and replies.
    const store = normalizeStore({
      rooms: { r1: [msg('dup', { text: 'first' }), msg('dup', { text: 'second' })] },
      order: ['r1'],
    });
    expect(store.rooms.r1).toHaveLength(2);
  });

  it('drops rooms that are not arrays or ended up empty', () => {
    const store = normalizeStore({ rooms: { r1: 'nope', r2: [], r3: [{ id: '' }] }, order: [] });
    expect(store.rooms).toEqual({});
  });
});

describe('putRoomLog', () => {
  it('stores a room and marks it most recently used', () => {
    let s = emptyStore();
    s = putRoomLog(s, 'a', [msg('1')]);
    s = putRoomLog(s, 'b', [msg('2')]);
    s = putRoomLog(s, 'a', [msg('3')]);
    expect(s.order).toEqual(['b', 'a']);
  });

  it('does not mutate the input store', () => {
    const before = putRoomLog(emptyStore(), 'a', [msg('1')]);
    const snapshot = JSON.stringify(before);
    putRoomLog(before, 'b', [msg('2')]);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('drops an emptied room instead of keeping a tombstone', () => {
    let s = putRoomLog(emptyStore(), 'a', [msg('1')]);
    s = putRoomLog(s, 'a', []);
    expect(s.rooms.a).toBeUndefined();
    expect(s.order).not.toContain('a');
  });

  it('caps a room to the per-room limit on write', () => {
    const s = putRoomLog(emptyStore(), 'a', fill(MAX_PERSISTED_MESSAGES_PER_ROOM + 5));
    expect(s.rooms.a).toHaveLength(MAX_PERSISTED_MESSAGES_PER_ROOM);
  });

  it('evicts the least-recently-used room past the room cap', () => {
    let s = emptyStore();
    for (let i = 0; i < MAX_PERSISTED_ROOMS + 3; i += 1) {
      s = putRoomLog(s, `room${i}`, [msg(`m${i}`)]);
    }
    expect(s.order).toHaveLength(MAX_PERSISTED_ROOMS);
    expect(s.rooms.room0).toBeUndefined();
    expect(s.rooms.room2).toBeUndefined();
    expect(s.rooms[`room${MAX_PERSISTED_ROOMS + 2}`]).toBeDefined();
  });

  it('keeps a room alive by re-writing it, even as others are added', () => {
    let s = putRoomLog(emptyStore(), 'keepme', [msg('a')]);
    for (let i = 0; i < MAX_PERSISTED_ROOMS - 1; i += 1) {
      s = putRoomLog(s, `room${i}`, [msg(`m${i}`)]);
      s = putRoomLog(s, 'keepme', [msg(`touch${i}`)]);
    }
    s = putRoomLog(s, 'overflow', [msg('z')]);
    expect(s.rooms.keepme).toBeDefined();
  });
});

describe('pruneStore byte budget', () => {
  it('drops whole least-recent rooms until the store fits', () => {
    // Three rooms of ~1MB each: over the 2MB budget, so the oldest goes.
    const big = (id: string): StoredChatMessage[] =>
      Array.from({ length: 200 }, (_, i) => msg(`${id}-${i}`, { text: 'x'.repeat(5_000) }));
    const store: ChatLogStore = {
      rooms: { old: big('old'), mid: big('mid'), recent: big('recent') },
      seen: {},
      order: ['old', 'mid', 'recent'],
    };
    const pruned = pruneStore(store);
    expect(pruned.rooms.recent).toBeDefined();
    expect(pruned.rooms.old).toBeUndefined();
    // Whole rooms only: a surviving room is never truncated to fit.
    expect(pruned.rooms.recent).toHaveLength(200);
  });

  it('never evicts the only remaining room, even if it alone exceeds the budget', () => {
    const store: ChatLogStore = {
      rooms: { solo: [msg('a', { text: 'x'.repeat(4 * 1024 * 1024) })] },
      seen: {},
      order: ['solo'],
    };
    expect(pruneStore(store).rooms.solo).toBeDefined();
  });
});

describe('clearRoomLog', () => {
  it('clears one room', () => {
    let s = putRoomLog(emptyStore(), 'a', [msg('1')]);
    s = putRoomLog(s, 'b', [msg('2')]);
    const out = clearRoomLog(s, 'a');
    expect(out.rooms.a).toBeUndefined();
    expect(out.rooms.b).toBeDefined();
    expect(out.order).toEqual(['b']);
  });

  it('clears everything when no key is given', () => {
    const s = putRoomLog(emptyStore(), 'a', [msg('1')]);
    expect(clearRoomLog(s)).toEqual(emptyStore());
  });

  it('is a no-op for an unknown key', () => {
    const s = putRoomLog(emptyStore(), 'a', [msg('1')]);
    expect(clearRoomLog(s, 'nope')).toEqual(s);
  });
});

describe('moveSpaceLogs', () => {
  it("re-keys every log of the moved Space in place, and no other Space's, even one sharing its id as a prefix", () => {
    let s = putRoomLog(emptyStore(), chatLogKey('old', '__space__'), [msg('1')]);
    s = putRoomLog(s, chatLogKey('old-2', 'general'), [msg('2')]);
    s = putRoomLog(s, chatLogKey('old', 'general'), [msg('3')]);
    s = putRoomLog(s, chatLogKey('old', '~w:a|b'), [msg('4')]);
    const out = moveSpaceLogs(s, 'old', 'new');
    expect(out.order).toEqual([chatLogKey('new', '__space__'), chatLogKey('old-2', 'general'), chatLogKey('new', 'general'), chatLogKey('new', '~w:a|b')]);
    expect(out.rooms[chatLogKey('new', 'general')]).toEqual([msg('3')]);
    expect(out.rooms[chatLogKey('old-2', 'general')]).toEqual([msg('2')]);
    expect(Object.keys(out.rooms).some((k) => k.startsWith(chatLogKey('old', '')))).toBe(false);
    expect(whisperLogs(out, 'new')).toEqual({ 'a|b': { messages: [msg('4')] } });
  });
});

describe('clearSpaceLogs', () => {
  it("erases the Space's chat, room and whisper logs from rooms, seen and order, and no other Space's, even one sharing its id as a prefix", () => {
    let s = putRoomLog(emptyStore(), chatLogKey('space-1', '__space__'), [msg('1')], 5);
    s = putRoomLog(s, chatLogKey('space-10', 'general'), [msg('2')], 6);
    s = putRoomLog(s, chatLogKey('space-1', 'general'), [msg('3')], 7);
    s = putRoomLog(s, chatLogKey('space-1', '~w:a|b'), [msg('4')]);
    const out = clearSpaceLogs(s, 'space-1');
    expect(out.order).toEqual([chatLogKey('space-10', 'general')]);
    expect(Object.keys(out.rooms)).toEqual([chatLogKey('space-10', 'general')]);
    expect(out.seen).toEqual({ [chatLogKey('space-10', 'general')]: 6 });
  });
});

describe('seen time', () => {
  it('is saved by put, kept when a later save omits it, and dropped with an emptied room', () => {
    let s = putRoomLog(emptyStore(), 'a', [msg('1')], 500);
    expect(s.seen).toEqual({ a: 500 });
    s = putRoomLog(s, 'a', [msg('2')]);
    expect(s.seen).toEqual({ a: 500 });
    expect(putRoomLog(s, 'a', []).seen).toEqual({});
  });

  it('is loaded with its log', () => {
    const s = putRoomLog(putRoomLog(emptyStore(), chatLogKey('sp', '~w:u2'), [msg('w')], 7), 'plain', [msg('p')]);
    expect(savedLog(s, chatLogKey('sp', '~w:u2'))).toEqual({ messages: [msg('w')], seenAt: 7 });
    expect(savedLog(s, 'plain')).toEqual({ messages: [msg('p')] });
    expect(whisperLogs(s, 'sp')).toEqual({ u2: { messages: [msg('w')], seenAt: 7 } });
  });

  it('is normalized: finite positive numbers for keys in rooms only', () => {
    const store = normalizeStore({
      rooms: { a: [msg('1')], b: [msg('2')], c: [msg('3')], d: [msg('4')] },
      seen: { a: 9, b: -1, c: 'x', d: Number.NaN, gone: 5 },
      order: [],
    });
    expect(store.seen).toEqual({ a: 9 });
    expect(normalizeStore({ rooms: { a: [msg('1')] } }).seen).toEqual({});
  });

  it('follows a moved Space and goes with cleared logs', () => {
    let s = putRoomLog(emptyStore(), chatLogKey('old', 'general'), [msg('1')], 3);
    s = putRoomLog(s, chatLogKey('old', '~w:u2'), [msg('2')], 4);
    const moved = moveSpaceLogs(s, 'old', 'new');
    expect(moved.seen).toEqual({ [chatLogKey('new', 'general')]: 3, [chatLogKey('new', '~w:u2')]: 4 });
    expect(clearWhisperLogs(moved).seen).toEqual({ [chatLogKey('new', 'general')]: 3 });
    expect(clearRoomLog(moved, chatLogKey('new', 'general')).seen).toEqual({ [chatLogKey('new', '~w:u2')]: 4 });
    expect(clearRoomLog(moved).seen).toEqual({});
  });

  it('is pruned with the evicted least-recently-used room', () => {
    let s = emptyStore();
    for (let i = 0; i < MAX_PERSISTED_ROOMS + 1; i += 1) s = putRoomLog(s, `room${i}`, [msg(`m${i}`)], i + 1);
    expect(s.seen.room0).toBeUndefined();
    expect(s.seen.room1).toBe(2);
    expect(Object.keys(s.seen)).toHaveLength(MAX_PERSISTED_ROOMS);
  });
});
