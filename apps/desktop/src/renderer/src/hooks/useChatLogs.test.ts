// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPACE_CHAT_KEY, type ChatMessage } from '../lib/chatTypes';
import { whisperLogKey } from '../lib/whisper';
import { useChatLogs } from './useChatLogs';

const SPACE = 'space-1';
const THREAD = whisperLogKey('["user-ada"]');
const history = { load: vi.fn(), loadWhispers: vi.fn(), save: vi.fn(), move: vi.fn(), clear: vi.fn() };
const world = vi.hoisted(() => ({ records: new Set<string>(), moved: false }));
vi.mock('../lib/spaceMove', () => ({
  spaceMovedFrom: (id: string) => (id === 'moved-space' ? 'space-1' : undefined),
  movedAway: (id: string) => world.moved && id === 'space-1',
}));
vi.mock('../lib/spaceRecord', () => ({ readSpace: (id: string) => (world.records.has(id) ? { id } : undefined) }));

beforeAll(() => {
  window.chickadee = { chatHistory: history } satisfies BridgeStub as unknown as typeof window.chickadee;
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  world.records = new Set([SPACE, 'space-2', 'moved-space']);
  world.moved = false;
  history.load.mockResolvedValue({ messages: [] });
  history.loadWhispers.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const msg = (id: string, at = 1): ChatMessage => ({ id, userId: 'user-ada', senderName: 'Ada', text: id, at, self: false });
/** Saved before anything live arrived. */
const old = (id: string): ChatMessage => msg(id, 0);

type Props = Parameters<typeof useChatLogs>[0];

function mount(initial: Partial<Props> = {}) {
  return renderHook((p: Partial<Props>) => useChatLogs({ spaceId: SPACE, roomId: null, enabled: true, persist: true, persistWhispers: true, ...p }), {
    initialProps: initial,
  });
}

/** Lets timers run and any answered load land. */
const flush = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** A load the test answers when it chooses: the window the restore-before-save rule lives in. */
function deferred<T>() {
  let answer!: (value: T) => void;
  let fail!: (err: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { promise, answer: (v: T) => act(async () => answer(v)), fail: () => act(async () => fail(new Error('unreadable'))) };
}

function deferLoad(key: string) {
  const d = deferred<{ messages: ChatMessage[]; seenAt?: number }>();
  history.load.mockImplementation((_space: string, k: string) => (k === key ? d.promise : Promise.resolve({ messages: [] })));
  return d;
}

/** The calls with an absent seenAt trimmed off, so a test names it only when it matters. */
const saves = (): unknown[][] => history.save.mock.calls.map((c) => (c[3] === undefined ? c.slice(0, 3) : c));

/** In a room whose (empty) saved log has landed, with the save that follows it written and forgotten. */
async function mountIn(roomId: string) {
  const view = mount({ roomId });
  await flush(1500);
  history.save.mockClear();
  return view;
}

describe('chat history: a key is written only once its saved log is back', () => {
  it('never writes a room it leaves before its saved log is back', async () => {
    const load = deferLoad('room-b');
    const { result, rerender } = mount({ roomId: 'room-b' });
    act(() => result.current.append('room-b', msg('m1'), false));
    rerender({ roomId: null });
    await load.answer({ messages: [old('h1')] });
    await flush(5000);
    expect(saves()).toEqual([]);
    expect(result.current.logs['room-b']).toBeUndefined();
  });

  it('writes nothing while the load is out, then the room with what arrived meanwhile', async () => {
    const load = deferLoad('room-b');
    const { result } = mount({ roomId: 'room-b' });
    act(() => result.current.append('room-b', msg('m1'), false));
    await flush(5000);
    expect(saves()).toEqual([]);

    await load.answer({ messages: [old('h1')] });
    expect(result.current.logs['room-b']!.messages.map((m) => m.id)).toEqual(['h1', 'm1']);
    await flush(1500);
    expect(saves().at(-1)).toEqual([SPACE, 'room-b', [old('h1'), msg('m1')]]);
  });

  it('never writes a room whose saved log could not be read', async () => {
    const load = deferLoad('room-b');
    const { result, rerender } = mount({ roomId: 'room-b' });
    await load.fail();
    act(() => result.current.append('room-b', msg('m1'), false));
    await flush(5000);
    rerender({ roomId: null });
    expect(saves()).toEqual([]);
  });

  it('holds a not-yet-loaded room back while a loaded key is written', async () => {
    const load = deferLoad('room-b');
    const { result } = mount({ roomId: 'room-b' });
    await flush();
    act(() => {
      result.current.append('room-b', msg('m1'), false);
      result.current.append(SPACE_CHAT_KEY, msg('s1'), false);
    });
    await flush(5000);
    expect(saves()).toEqual([[SPACE, SPACE_CHAT_KEY, [msg('s1')]]]);
    await load.answer({ messages: [] });
    await flush(1500);
    expect(saves()).toHaveLength(2);
  });

  it('holds a whisper thread back until the Space saved threads are back', async () => {
    const saved = deferred<Record<string, { messages: ChatMessage[]; seenAt?: number }>>();
    history.loadWhispers.mockReturnValue(saved.promise);
    const { result } = mount();
    await flush();
    act(() => result.current.append(THREAD, msg('w1'), true));
    await flush(5000);
    expect(saves()).toEqual([]);

    await saved.answer({ '["user-ada"]': { messages: [old('h1')] } });
    expect(result.current.logs[THREAD]!.messages.map((m) => m.id)).toEqual(['h1', 'w1']);
    expect(result.current.logs[THREAD]!.unread).toEqual(['w1']);
    await flush(1500);
    expect(saves()).toEqual([[SPACE, THREAD, [old('h1'), msg('w1')]]]);
  });

  it('neither loads nor writes a whisper thread with whisper history off, and still writes the Space log', async () => {
    const { result } = mount({ persistWhispers: false });
    await flush();
    act(() => {
      result.current.append(THREAD, msg('w1'), true);
      result.current.append(SPACE_CHAT_KEY, msg('s1'), false);
    });
    await flush(5000);
    expect(history.loadWhispers).not.toHaveBeenCalled();
    expect(saves()).toEqual([[SPACE, SPACE_CHAT_KEY, [msg('s1')]]]);
  });

  it('loads saved threads under the live ones when whisper history is switched on', async () => {
    history.loadWhispers.mockResolvedValue({ '["user-ada"]': { messages: [old('h1')] } });
    const { result, rerender } = mount({ persistWhispers: false });
    await flush();
    act(() => result.current.append(THREAD, msg('w1'), false));
    rerender({ persistWhispers: true });
    await flush();
    await flush(1500);
    expect(result.current.logs[THREAD]!.messages.map((m) => m.id)).toEqual(['h1', 'w1']);
    expect(saves()).toEqual([[SPACE, THREAD, [old('h1'), msg('w1')]]]);
  });

  it('clear with a predicate drops only the keys it matches', async () => {
    const { result } = mount();
    await flush();
    act(() => {
      result.current.append(THREAD, msg('w1'), false);
      result.current.append(SPACE_CHAT_KEY, msg('s1'), false);
    });
    act(() => result.current.clear((k) => k === THREAD));
    expect(Object.keys(result.current.logs)).toEqual([SPACE_CHAT_KEY]);
    await flush(1500);
    expect(saves()).toEqual([[SPACE, SPACE_CHAT_KEY, [msg('s1')]]]);
  });

  it('writes the room being left under its own name, at once', async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    rerender({ roomId: 'room-b' });
    expect(saves()).toEqual([[SPACE, 'room-a', [msg('a1')]]]);
    expect(result.current.logs['room-a']).toBeUndefined();
    await flush(5000);
    expect(saves()).toHaveLength(1);
  });

  it('writes nothing once persistence is switched off, since that erased the stored logs', async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    rerender({ roomId: 'room-a', persist: false });
    await flush(5000);
    expect(saves()).toEqual([]);
  });

  it('flushes every dirty key of the old Space once when the Space changes', async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => {
      result.current.append(SPACE_CHAT_KEY, msg('s1'), false);
      result.current.append('room-a', msg('a1'), false);
      result.current.append(THREAD, msg('w1'), false);
    });
    rerender({ roomId: 'room-a', spaceId: 'space-2' });
    expect(saves().map(([space, key]) => [space, key]).sort()).toEqual(
      [[SPACE, SPACE_CHAT_KEY], [SPACE, 'room-a'], [SPACE, THREAD]].sort(),
    );
    await flush(5000);
    expect(saves()).toHaveLength(3);
    expect(result.current.logs).toEqual({});
    expect(history.move).not.toHaveBeenCalled();
  });

  it('writes nothing for a Space removed while active, since removing it erased its stored logs', async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    world.records.delete(SPACE);
    rerender({ roomId: 'room-a', spaceId: null });
    await flush(5000);
    expect(saves()).toEqual([]);
  });

  it('still writes the dirty lines of a Space that moved, under its old id', async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    world.records.delete(SPACE);
    world.moved = true;
    rerender({ roomId: 'room-a', spaceId: 'moved-space' });
    expect(saves()).toEqual([[SPACE, 'room-a', [msg('a1')]]]);
  });

  it("hands main a moved Space's logs between the old id's last save and the new id's first load", async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    history.load.mockClear();
    history.loadWhispers.mockClear();
    rerender({ roomId: 'room-a', spaceId: 'moved-space' });
    expect(history.move).toHaveBeenCalledWith(SPACE, 'moved-space');
    const moved = history.move.mock.invocationCallOrder[0]!;
    expect(saves()).toHaveLength(1);
    expect(history.save.mock.invocationCallOrder[0]).toBeLessThan(moved);
    expect(history.load).toHaveBeenCalledWith('moved-space', 'room-a');
    expect(Math.min(...history.load.mock.invocationCallOrder, ...history.loadWhispers.mock.invocationCallOrder)).toBeGreaterThan(moved);
  });
});

describe('chat history: what reaches main, and when', () => {
  it('hands a burst to main as one save, a window after its first message', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    await flush(100);
    act(() => result.current.append('room-a', msg('a2'), false));
    await flush(100);
    act(() => result.current.append('room-a', msg('a3'), false));
    await flush(1299);
    expect(saves()).toEqual([]);
    await flush(1);
    expect(saves()).toEqual([[SPACE, 'room-a', [msg('a1'), msg('a2'), msg('a3')]]]);
  });

  it('saves a steady stream once a window, so nothing waits for a pause', async () => {
    const { result } = await mountIn('room-a');
    for (let i = 0; i < 6; i += 1) {
      act(() => result.current.append('room-a', msg(`a${i}`), false));
      await flush(500);
    }
    expect(saves().map(([, , written]) => (written as ChatMessage[]).length)).toEqual([3, 6]);
  });

  it('writes the room at once when leaving it, without waiting out the window', async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    rerender({ roomId: null });
    expect(saves()).toEqual([[SPACE, 'room-a', [msg('a1')]]]);
    await flush(5000);
    expect(saves()).toHaveLength(1);
  });
});

describe('chat logs: the keyed store', () => {
  it('keeps `threads` identical when a room or Space line arrives', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append(THREAD, msg('w1'), true));
    const before = result.current.threads;
    expect(before.map((t) => [t.key, t.unread])).toEqual([['["user-ada"]', 1]]);
    act(() => result.current.append('room-a', msg('a1'), false));
    act(() => result.current.append(SPACE_CHAT_KEY, msg('s1'), true));
    expect(result.current.threads).toBe(before);
  });

  it('merges saved logs into live ones when persistence is switched on, emptying nothing', async () => {
    history.load.mockImplementation((_space: string, key: string) => Promise.resolve({ messages: key === 'room-a' ? [old('h1')] : [] }));
    history.loadWhispers.mockResolvedValue({ '["user-ada"]': { messages: [old('hw')] } });
    const { result, rerender } = mount({ roomId: 'room-a', persist: false });
    await flush();
    act(() => {
      result.current.append('room-a', msg('a1'), false);
      result.current.append(THREAD, msg('w1'), true);
    });
    const live = result.current.logs['room-a'];
    rerender({ roomId: 'room-a', persist: true });
    expect(result.current.logs['room-a']).toBe(live);
    await flush(1500);
    expect(result.current.logs['room-a']!.messages.map((m) => m.id)).toEqual(['h1', 'a1']);
    expect(result.current.logs[THREAD]!.messages.map((m) => m.id)).toEqual(['hw', 'w1']);
    expect(result.current.logs[THREAD]!.unread).toEqual(['w1']);
    expect(result.current.threads).toHaveLength(1);
    expect(saves().map(([, key]) => key).sort()).toEqual(['room-a', THREAD].sort());
  });

  it('deleteMessage removes an id from every entry holding it and reports whether any did', async () => {
    const { result } = await mountIn('room-a');
    act(() => {
      result.current.append('room-a', msg('x'), false);
      result.current.append(THREAD, msg('x'), false);
    });
    let hit = false;
    act(() => void (hit = result.current.deleteMessage('x')));
    expect(hit).toBe(true);
    expect(result.current.logs['room-a']!.messages).toEqual([]);
    act(() => void (hit = result.current.deleteMessage('x')));
    expect(hit).toBe(false);
  });

  it('clear forgets the dirty mark, so a cleared log is not written back', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), true));
    act(() => result.current.clear());
    await flush(5000);
    expect(saves()).toEqual([]);
    expect(result.current.logs).toEqual({});
  });

  it('revise applies an edit to a held message and writes the key', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    act(() => result.current.revise('room-a', 'a1', 'user-ada', { text: 'edited', rev: 1 }));
    expect(result.current.logs['room-a']!.messages[0]).toMatchObject({ text: 'edited', rev: 1 });
    await flush(1500);
    expect(saves().at(-1)).toEqual([SPACE, 'room-a', [expect.objectContaining({ id: 'a1', text: 'edited', rev: 1 })]]);
  });

  it('a second copy of a held id never replaces the first, and counts no unread', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), false));
    act(() => result.current.append('room-a', { ...msg('a1', 2), userId: 'user-eve', senderName: 'Eve', text: 'forged' }, true));
    expect(result.current.logs['room-a']!.messages).toEqual([expect.objectContaining({ id: 'a1', userId: 'user-ada', text: 'a1' })]);
    expect(result.current.logs['room-a']!.unread).toEqual([]);
  });

  it('a delete for everyone of an unread line takes its unread with it', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append('room-a', msg('a1'), true));
    act(() => result.current.revise('room-a', 'a1', 'user-ada', { text: '', rev: 1, deleted: true }));
    expect(result.current.logs['room-a']!.unread).toEqual([]);
  });

  it('hides tombstones from threads, and a thread of only tombstones is not listed', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append(THREAD, msg('w1', 1), false));
    act(() => result.current.append(THREAD, msg('w2', 2), false));
    act(() => result.current.revise(THREAD, 'w2', 'user-ada', { text: '', rev: 1, deleted: true }));
    expect(result.current.threads[0]!.messages.map((m) => m.id)).toEqual(['w1']);
    act(() => result.current.revise(THREAD, 'w1', 'user-ada', { text: '', rev: 1, deleted: true }));
    expect(result.current.threads).toEqual([]);
  });

  it("a delete that arrives while the room's saved log is still loading hides that line once the log lands", async () => {
    const load = deferLoad('room-a');
    const { result } = mount({ roomId: 'room-a' });
    act(() => result.current.revise('room-a', 'h1', 'user-ada', { text: '', rev: 1, deleted: true }));
    await load.answer({ messages: [old('h1')] });
    expect(result.current.logs['room-a']!.messages).toEqual([expect.objectContaining({ id: 'h1', deleted: true, rev: 1 })]);
    await flush(1500);
    expect(saves().at(-1)).toEqual([SPACE, 'room-a', [expect.objectContaining({ id: 'h1', deleted: true })]]);
  });

  it('a replayed tombstone that lands before the saved log hides that line once it loads', async () => {
    const load = deferLoad('room-a');
    const { result } = mount({ roomId: 'room-a' });
    act(() => result.current.merge('room-a', [{ ...msg('h1', 0), text: '', rev: 1, deleted: true }], false));
    await load.answer({ messages: [old('h1')] });
    expect(result.current.logs['room-a']!.messages).toEqual([expect.objectContaining({ id: 'h1', deleted: true, rev: 1 })]);
  });

  it('the pending list for one key holds at most 64 revisions', async () => {
    const load = deferLoad('room-a');
    const { result } = mount({ roomId: 'room-a' });
    act(() => {
      for (let i = 0; i < 65; i += 1) result.current.revise('room-a', `h${i}`, 'user-ada', { text: '', rev: 1, deleted: true });
    });
    await load.answer({ messages: Array.from({ length: 65 }, (_, i) => old(`h${i}`)) });
    const deleted = result.current.logs['room-a']!.messages.filter((m) => m.deleted).map((m) => m.id);
    expect(deleted).toHaveLength(64);
    expect(deleted).not.toContain('h0');
  });

  it('drops a revision of an unknown id once the log has loaded, minting nothing', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.revise('room-a', 'ghost', 'user-ada', { text: '', rev: 1, deleted: true }));
    expect(result.current.logs['room-a']).toBeUndefined();
  });

  it('drop saves a removed thread as empty', async () => {
    const { result } = await mountIn('room-a');
    act(() => result.current.append(THREAD, msg('w1'), false));
    await flush(1500);
    history.save.mockClear();
    act(() => result.current.drop(THREAD));
    await flush(1500);
    expect(saves()).toEqual([[SPACE, THREAD, []]]);
    expect(result.current.threads).toEqual([]);
  });
});

describe('seen time', () => {
  it('restores the saved seenAt and saves the stamp of leaving', async () => {
    history.load.mockImplementation((_space: string, key: string) => Promise.resolve({ messages: key === 'room-a' ? [old('h1')] : [], seenAt: 42 }));
    const { result } = mount({ roomId: 'room-a' });
    await flush(1500);
    expect(result.current.logs['room-a']!.seenAt).toBe(42);
    const at = Date.now();
    act(() => result.current.leaveSeen('room-a'));
    await flush(1500);
    expect(saves().at(-1)).toEqual([SPACE, 'room-a', [old('h1')], at]);
  });

  it('puts the divider in once the restore lands for a log already on screen', async () => {
    const load = deferLoad('room-a');
    const { result } = mount({ roomId: 'room-a' });
    act(() => result.current.enterSeen('room-a'));
    await load.answer({ messages: [msg('h1', 1), msg('h2', 9)], seenAt: 5 });
    expect(result.current.logs['room-a']!.newFrom).toBe('h2');
  });

  it('puts the divider in when a replay lands in the log on screen, counting no unread', async () => {
    const load = deferLoad('room-a');
    const { result } = mount({ roomId: 'room-a' });
    act(() => result.current.enterSeen('room-a'));
    await load.answer({ messages: [msg('h1', 1)], seenAt: 5 });
    act(() => result.current.merge('room-a', [msg('r1', 9)], false));
    expect(result.current.logs['room-a']).toMatchObject({ newFrom: 'r1', unread: [] });
  });

  it('keeps the gap when a restore of older lines lands after the replay', async () => {
    const load = deferLoad('room-a');
    const { result } = mount({ roomId: 'room-a' });
    act(() => result.current.merge('room-a', [msg('r1', 9), msg('r2', 10)], true));
    await load.answer({ messages: [msg('h1', 1)] });
    expect(result.current.logs['room-a']!.gapBefore).toBe('r1');
  });

  it('sets no gap when the restore holding the oldest line landed first', async () => {
    const load = deferLoad('room-a');
    const { result } = mount({ roomId: 'room-a' });
    await load.answer({ messages: [msg('r1', 9)] });
    act(() => result.current.merge('room-a', [msg('r1', 9), msg('r2', 10)], true));
    expect(result.current.logs['room-a']!.gapBefore).toBeUndefined();
  });

  it('writes the stamp of the room being left', async () => {
    const { result, rerender } = await mountIn('room-a');
    act(() => {
      result.current.append('room-a', msg('a1'), false);
      result.current.enterSeen('room-a');
    });
    rerender({ roomId: null });
    expect(history.save).toHaveBeenLastCalledWith(SPACE, 'room-a', [msg('a1')], Date.now());
  });
});
