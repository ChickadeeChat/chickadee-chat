// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage } from '../lib/chatTypes';
import { useChatPersistence } from './useChatPersistence';

const SPACE = 'space-1';
const history = { load: vi.fn(), save: vi.fn(), clear: vi.fn() };
const restore = vi.fn();

beforeAll(() => {
  window.chickadee = { chatHistory: history } as unknown as typeof window.chickadee;
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  history.load.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const msg = (id: string): ChatMessage => ({ id, userId: 'user-ada', senderName: 'Ada', text: id, at: 1, self: false });

type Props = Parameters<typeof useChatPersistence>[0];

function mount(initial: Partial<Props> = {}) {
  return renderHook(
    (p: Partial<Props>) => useChatPersistence({ spaceId: SPACE, roomId: null, messages: [], enabled: true, restore, ...p }),
    { initialProps: initial },
  );
}

/** Lets timers run and any answered load land. */
const flush = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** A load the test answers when it chooses: the window bug 4 lived in. */
function deferLoad() {
  let answer!: (messages: ChatMessage[]) => void;
  let fail!: (err: Error) => void;
  history.load.mockReturnValueOnce(
    new Promise<ChatMessage[]>((resolve, reject) => {
      answer = resolve;
      fail = reject;
    }),
  );
  return {
    answer: (messages: ChatMessage[]) => act(async () => answer(messages)),
    fail: () => act(async () => fail(new Error('unreadable'))),
  };
}

const saves = (): unknown[][] => history.save.mock.calls;

/** In a room whose (empty) saved log has landed, with the save that follows it written and forgotten. */
async function mountIn(roomId: string) {
  const view = mount({ roomId });
  await flush(1500);
  history.save.mockClear();
  return view;
}

describe('chat history: a room is written only once its saved log is back', () => {
  it('never writes a room it leaves before its saved log is back', async () => {
    const load = deferLoad();
    const { rerender } = mount();
    rerender({ roomId: 'room-b' });
    rerender({ roomId: null });
    await load.answer([msg('h1')]);
    await flush(5000);
    expect(saves()).toEqual([]);
    expect(restore).not.toHaveBeenCalled();
  });

  it('writes nothing while the load is out, then the room with what arrived meanwhile', async () => {
    const load = deferLoad();
    const { rerender } = mount({ roomId: 'room-b' });
    rerender({ roomId: 'room-b', messages: [msg('m1')] });
    await flush(5000);
    expect(saves()).toEqual([]);

    await load.answer([msg('h1')]);
    expect(restore).toHaveBeenCalledWith([msg('h1')]);
    // What useRoomChat makes of it: the saved log, then what arrived while it loaded.
    rerender({ roomId: 'room-b', messages: [msg('h1'), msg('m1')] });
    await flush(1500);
    expect(history.save).toHaveBeenLastCalledWith(SPACE, 'room-b', [msg('h1'), msg('m1')]);
  });

  it('never writes a room whose saved log could not be read', async () => {
    const load = deferLoad();
    const { rerender } = mount({ roomId: 'room-b' });
    await load.fail();
    rerender({ roomId: 'room-b', messages: [msg('m1')] });
    await flush(5000);
    rerender({ roomId: null, messages: [msg('m1')] });
    expect(saves()).toEqual([]);
  });

  it('writes the room being left under its own name, from the buffer it held', async () => {
    const { rerender } = mount({ roomId: 'room-a' });
    await flush();
    rerender({ roomId: 'room-a', messages: [msg('a1')] });
    history.save.mockClear();
    deferLoad();
    // The render that moves to room-b still holds room-a's buffer: the reset lands a render later.
    rerender({ roomId: 'room-b', messages: [msg('a1')] });
    rerender({ roomId: 'room-b', messages: [] });
    await flush(5000);
    expect(saves()).toEqual([[SPACE, 'room-a', [msg('a1')]]]);
  });

  it('writes nothing once history is switched off, since that erased the stored logs', async () => {
    const { rerender } = mount({ roomId: 'room-a' });
    await flush();
    rerender({ roomId: 'room-a', messages: [msg('a1')] });
    history.save.mockClear();
    rerender({ roomId: 'room-a', messages: [msg('a1')], enabled: false });
    await flush(5000);
    expect(saves()).toEqual([]);
  });
});

describe('chat history: what reaches main, and when', () => {
  it('hands a burst to main as one save, a window after its first message', async () => {
    const { rerender } = await mountIn('room-a');
    rerender({ roomId: 'room-a', messages: [msg('a1')] });
    await flush(100);
    rerender({ roomId: 'room-a', messages: [msg('a1'), msg('a2')] });
    await flush(100);
    rerender({ roomId: 'room-a', messages: [msg('a1'), msg('a2'), msg('a3')] });
    await flush(1299);
    expect(saves()).toEqual([]);
    await flush(1);
    expect(saves()).toEqual([[SPACE, 'room-a', [msg('a1'), msg('a2'), msg('a3')]]]);
  });

  it('saves a steady stream once a window, so nothing waits for a pause', async () => {
    const { rerender } = await mountIn('room-a');
    const log: ChatMessage[] = [];
    for (let i = 0; i < 6; i += 1) {
      log.push(msg(`a${i}`));
      rerender({ roomId: 'room-a', messages: [...log] });
      await flush(500);
    }
    // Six messages over three seconds: two windows closed, each with the log as it stood.
    expect(saves().map(([, , written]) => (written as ChatMessage[]).length)).toEqual([3, 6]);
  });

  it('writes the room at once when leaving it, without waiting out the window', async () => {
    const { rerender } = await mountIn('room-a');
    rerender({ roomId: 'room-a', messages: [msg('a1')] });
    rerender({ roomId: null, messages: [msg('a1')] });
    expect(saves()).toEqual([[SPACE, 'room-a', [msg('a1')]]]);
    await flush(5000);
    expect(saves()).toHaveLength(1);
  });
});
