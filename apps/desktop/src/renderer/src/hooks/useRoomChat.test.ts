// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatImageMeta, NonMirrorMessage, Peer, ServerMessage } from '@chickadee/shared';
import type { ChatMessage } from '../lib/chatTypes';
import type { ChatImagesArgs } from './useChatImages';

const playCue = vi.fn((..._a: unknown[]) => true);
vi.mock('../lib/sfx', () => ({ playCue: (...a: unknown[]) => playCue(...a) }));

// Images have their own suite; here only what room chat hands them matters.
const images = vi.hoisted(() => ({
  args: null as ChatImagesArgs | null,
  queueFromMessage: vi.fn(),
  loadImage: vi.fn(),
  probe: vi.fn(),
  stateFor: vi.fn(),
}));
vi.mock('./useChatImages', () => ({
  useChatImages: (args: ChatImagesArgs) => {
    images.args = args;
    const { queueFromMessage, loadImage, probe, stateFor } = images;
    return { queueFromMessage, loadImage, probe, stateFor };
  },
}));

const ME = 'user-me';
const ADA = { id: 'peer-ada', userId: 'user-ada', displayName: 'Ada', voicePreference: 'female' } as Peer;
const IMAGE: ChatImageMeta = { hash: 'a'.repeat(64), mime: 'image/webp', width: 10, height: 10, sizeBytes: 4 };
const history = { load: vi.fn(), save: vi.fn(), clear: vi.fn() };

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let useRoomChat: typeof import('./useRoomChat').useRoomChat;
let writeSetting: typeof import('../lib/settings').writeSetting;
let presence: typeof import('../lib/presence');

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings: vi.fn(), chatHistory: history } as unknown as typeof window.chickadee;
  ({ useRoomChat } = await import('./useRoomChat'));
  ({ writeSetting } = await import('../lib/settings'));
  presence = await import('../lib/presence');
});

const listeners = new Set<(msg: ServerMessage) => void>();
// Stable, like signaling's: a new subscribe per render would resubscribe each time.
const signaling = {
  subscribe: (fn: (msg: ServerMessage) => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  send: vi.fn<(msg: NonMirrorMessage) => void>(),
};
const spawnFloat = vi.fn();
const onNewMessage = vi.fn();
const onSelfMessage = vi.fn();

type Args = Parameters<typeof useRoomChat>[0];

function mount(props: Partial<Args> = {}) {
  return renderHook(
    (p: Partial<Args>) =>
      useRoomChat({
        signaling,
        iceServers: [],
        displayName: 'Me',
        userId: ME,
        spaceId: 'space-1',
        roomId: 'room-1',
        enabled: true,
        spawnFloat,
        onNewMessage,
        onSelfMessage,
        ...p,
      }),
    { initialProps: props },
  );
}

/** A chat message as the server relays it: `userId` stamped from the connection, `mid` always present. */
const arrive = (fields: Record<string, unknown> = {}): void =>
  act(() => {
    const msg = { type: 'chat', from: ADA.id, userId: ADA.userId, text: 'hi', mid: 'm1', ...fields } as ServerMessage;
    for (const fn of listeners) fn(msg);
  });

beforeEach(() => {
  vi.clearAllMocks();
  history.load.mockResolvedValue([]);
  presence.resetPresence();
  presence.writePresence((s) => ({ ...s, peers: [ADA] }));
  writeSetting('reactionsEnabled', true);
});
afterEach(cleanup);

describe('room chat: arrivals', () => {
  it("logs an arrival under the sender's name and voice, and plays the chat cue", () => {
    const { result } = mount();
    arrive();
    expect(result.current.messages).toEqual([
      expect.objectContaining({
        id: 'm1',
        userId: ADA.userId,
        senderName: 'Ada',
        text: 'hi',
        self: false,
        mentioned: false,
        voicePreference: 'female',
      }),
    ]);
    expect(playCue.mock.calls).toEqual([['chat']]);
    expect(onNewMessage).toHaveBeenCalledWith(result.current.messages[0]);
  });

  it('flags an @-mention of us and plays the mention cue instead', () => {
    const { result } = mount();
    arrive({ text: 'look @Me' });
    expect(result.current.messages[0].mentioned).toBe(true);
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
  });

  it('keeps a valid image and drops a malformed one, since a Space may point at any server', () => {
    const { result } = mount();
    arrive({ mid: 'm1', image: IMAGE });
    arrive({ mid: 'm2', image: { ...IMAGE, hash: 'not-a-hash' } });
    expect(result.current.messages.map((m) => m.image)).toEqual([IMAGE, undefined]);
  });

  it('drops a message whole while chat is off: no log, no cue, no fan-out', () => {
    const { result } = mount({ enabled: false });
    arrive();
    expect(result.current.messages).toEqual([]);
    expect(playCue).not.toHaveBeenCalled();
    expect(onNewMessage).not.toHaveBeenCalled();
  });

  it('floats a reaction even with chat off, and never logs it', () => {
    const { result } = mount({ enabled: false });
    arrive({ text: '🎉', reaction: true });
    expect(spawnFloat).toHaveBeenCalledWith('🎉', ADA.id, 'reaction');
    expect(result.current.messages).toEqual([]);
  });

  it('drops a reaction while reactions are switched off here', () => {
    writeSetting('reactionsEnabled', false);
    mount();
    arrive({ text: '🎉', reaction: true });
    expect(spawnFloat).not.toHaveBeenCalled();
  });

  it('empties the log on a room change', () => {
    const { result, rerender } = mount();
    arrive();
    rerender({ roomId: 'room-2' });
    expect(result.current.messages).toEqual([]);
  });
});

describe('room chat: history', () => {
  const saved = (id: string, fields: Partial<ChatMessage> = {}): ChatMessage => ({
    id,
    userId: ADA.userId,
    senderName: 'Ada',
    text: id,
    at: 0,
    self: false,
    ...fields,
  });

  it('restores the saved log ahead of what arrived while it loaded, once per id', async () => {
    let answer!: (log: ChatMessage[]) => void;
    history.load.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { result } = mount();
    arrive({ mid: 'm2' });
    await act(async () => answer([saved('h1'), saved('h1')]));
    expect(result.current.messages.map((m) => m.id)).toEqual(['h1', 'm2']);
  });

  it('probes the cache for the images in a restored log', async () => {
    history.load.mockResolvedValueOnce([saved('h1', { image: IMAGE })]);
    mount();
    await act(async () => {});
    expect(images.probe).toHaveBeenLastCalledWith([IMAGE]);
  });
});

describe('room chat: images', () => {
  it('queues an arriving image for download from its sender', () => {
    mount();
    arrive({ image: IMAGE });
    expect(images.queueFromMessage).toHaveBeenCalledWith(IMAGE, ADA.userId);
  });

  it('serves only images it posted, and only while they are in the log', () => {
    const { result } = mount();
    arrive({ image: { ...IMAGE, hash: 'b'.repeat(64) } });
    act(() => result.current.sendChat('', undefined, IMAGE));
    expect([...images.args!.ownImages.keys()]).toEqual([IMAGE.hash]);
    act(() => result.current.deleteLocal(result.current.messages[1].id));
    expect(images.args!.ownImages.size).toBe(0);
  });
});

describe('room chat: our own messages', () => {
  it('echoes a message at once and sends it under the same id', () => {
    const { result } = mount();
    act(() => result.current.sendChat('  hello  ', 'm0'));
    const [echo] = result.current.messages;
    expect(echo).toEqual(expect.objectContaining({ userId: ME, senderName: 'Me', text: 'hello', self: true, replyTo: 'm0' }));
    expect(signaling.send).toHaveBeenCalledWith({ type: 'chat', text: 'hello', mid: echo.id, replyTo: 'm0' });
    expect(onSelfMessage).toHaveBeenCalledWith(echo);
  });

  it('sends an image-only post, and nothing for an empty one', () => {
    const { result } = mount();
    act(() => result.current.sendChat('   '));
    act(() => result.current.sendChat('', undefined, IMAGE));
    expect(result.current.messages).toEqual([expect.objectContaining({ text: '', image: IMAGE })]);
    expect(signaling.send).toHaveBeenCalledTimes(1);
  });

  it('floats our own reaction and sends it, outside the log', () => {
    const { result } = mount();
    act(() => result.current.react('🎉'));
    expect(spawnFloat).toHaveBeenCalledWith('🎉', 'self', 'reaction');
    expect(signaling.send).toHaveBeenCalledWith({ type: 'chat', text: '🎉', reaction: true });
    expect(result.current.messages).toEqual([]);
  });

  it('deletes a message from this view only', () => {
    const { result } = mount();
    arrive({ mid: 'm1' });
    arrive({ mid: 'm2' });
    act(() => result.current.deleteLocal('m1'));
    expect(result.current.messages.map((m) => m.id)).toEqual(['m2']);
    expect(signaling.send).not.toHaveBeenCalled();
  });
});
