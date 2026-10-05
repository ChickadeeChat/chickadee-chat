// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatImageMeta, NonMirrorMessage, Peer, ServerMessage } from '@chickadee/shared';
import type { ChatMessage } from '../lib/chatTypes';
import type { ChatImagesArgs } from './useChatImages';

const playCue = vi.fn((..._a: unknown[]) => true);
const notify = vi.fn();
const speakChat = vi.fn();
vi.mock('../lib/sfx', () => ({ playCue: (...a: unknown[]) => playCue(...a) }));
vi.mock('../lib/notify', () => ({ notify: (...a: unknown[]) => notify(...a) }));
vi.mock('../lib/tts', () => ({ speakChat: (...a: unknown[]) => speakChat(...a) }));
// jsdom has no canvas; the badge only has to say which count it drew.
vi.mock('../lib/trayIcon', () => ({ generateBadgeOverlay: (count: number) => `badge:${count}` }));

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
const history = { load: vi.fn(), loadWhispers: vi.fn(), save: vi.fn(), clear: vi.fn() };
const setBadge = vi.fn();

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let useChat: typeof import('./useChat').useChat;
let writeSetting: typeof import('../lib/settings').writeSetting;
let writeSettings: typeof import('../lib/settings').writeSettings;
let presence: typeof import('../lib/presence');

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: ME },
    saveSettings: vi.fn(),
    chatHistory: history,
    setBadge,
  } as unknown as typeof window.chickadee;
  ({ useChat } = await import('./useChat'));
  ({ writeSetting, writeSettings } = await import('../lib/settings'));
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
  setMirror: vi.fn(),
};
const spawnFloat = vi.fn();

type Args = Parameters<typeof useChat>[0];

function mount(props: Partial<Args> = {}) {
  return renderHook(
    (p: Partial<Args>) =>
      useChat({
        signaling,
        iceServers: [],
        displayName: 'Me',
        userId: ME,
        spaceId: 'space-1',
        roomId: 'room-1',
        enabled: true,
        spaceChatOff: false,
        roomChatOff: false,
        windowFocused: true,
        spawnFloat,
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

/** Whether the window has focus as an arrival lands (read then, not rendered). */
const setFocused = (focused: boolean): void => void vi.spyOn(document, 'hasFocus').mockReturnValue(focused);

beforeEach(() => {
  writeSettings({ reactionsEnabled: true, chatVisible: false, chatHistoryPersist: true, badgeNotificationsEnabled: true });
  vi.clearAllMocks();
  history.load.mockResolvedValue([]);
  history.loadWhispers.mockResolvedValue({});
  presence.resetPresence();
  presence.writePresence((s) => ({ ...s, peers: [ADA] }));
  setFocused(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('chat: arrivals', () => {
  it("logs an arrival under the sender's name and voice, and plays the chat cue", () => {
    const { result } = mount();
    arrive();
    expect(result.current.room.messages).toEqual([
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
    expect(speakChat).toHaveBeenCalledWith(result.current.room.messages[0]);
  });

  it('flags an @-mention of us and plays the mention cue instead', () => {
    const { result } = mount();
    arrive({ text: 'look @Me' });
    expect(result.current.room.messages[0].mentioned).toBe(true);
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
  });

  it('keeps the image a message carries', () => {
    const { result } = mount();
    arrive({ mid: 'm1', image: IMAGE });
    arrive({ mid: 'm2' });
    expect(result.current.room.messages.map((m) => m.image)).toEqual([IMAGE, undefined]);
  });

  it('drops a message whole while chat is off: no log, cue, badge, toast or speech', () => {
    setFocused(false);
    const { result } = mount({ enabled: false, windowFocused: false });
    arrive({ text: 'look @Me' });
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
    expect(playCue).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(speakChat).not.toHaveBeenCalled();
    expect(setBadge).not.toHaveBeenCalledWith(1, expect.anything());
  });

  it('floats a reaction even with chat off, and never logs it', () => {
    const { result } = mount({ enabled: false });
    arrive({ text: '🎉', reaction: true });
    expect(spawnFloat).toHaveBeenCalledWith('🎉', ADA.id, 'reaction');
    expect(result.current.room.messages).toEqual([]);
  });

  it('drops a reaction while reactions are switched off here', () => {
    writeSetting('reactionsEnabled', false);
    mount();
    arrive({ text: '🎉', reaction: true });
    expect(spawnFloat).not.toHaveBeenCalled();
  });

  it('empties the room log on a room change', () => {
    const { result, rerender } = mount();
    arrive();
    rerender({ roomId: 'room-2' });
    expect(result.current.room.messages).toEqual([]);
  });
});

describe('chat: history', () => {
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
    history.load.mockImplementation((_space: string, key: string) =>
      key === 'room-1' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve([]),
    );
    const { result } = mount();
    arrive({ mid: 'm2' });
    await act(async () => answer([saved('h1'), saved('h1')]));
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['h1', 'm2']);
  });

  it('probes the cache for the images in a restored log', async () => {
    history.load.mockImplementation(async (_space: string, key: string) => (key === 'room-1' ? [saved('h1', { image: IMAGE })] : []));
    mount();
    await act(async () => {});
    expect(images.probe).toHaveBeenLastCalledWith([IMAGE]);
  });

  it('empties the log and its badge when history is switched off, since that erased it', () => {
    const { result } = mount();
    arrive();
    act(() => writeSetting('chatHistoryPersist', false));
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
  });

  it("erases another room's stored log alone, and this room's live log with its own", () => {
    const { result } = mount();
    arrive();
    act(() => result.current.clearRoom('room-2'));
    expect(history.clear).toHaveBeenLastCalledWith('space-1', 'room-2');
    expect(result.current.room.messages).toHaveLength(1);

    act(() => result.current.clearRoom('room-1'));
    expect(history.clear).toHaveBeenLastCalledWith('space-1', 'room-1');
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
  });
});

describe('chat: badges and the mention toast', () => {
  it('counts what arrives while the panel is closed, until any opening of it', () => {
    const { result } = mount();
    arrive({ mid: 'm1' });
    arrive({ mid: 'm2' });
    expect(result.current.unread).toBe(2);
    // The button, the keybind and "/" all open the panel through this one write.
    act(() => writeSetting('chatVisible', true));
    expect(result.current.unread).toBe(0);
    arrive({ mid: 'm3' });
    expect(result.current.unread).toBe(0);
  });

  it('counts a mention even with the panel open, and toasts it only while unfocused', () => {
    writeSetting('chatVisible', true);
    const { result } = mount();
    arrive({ mid: 'm1', text: 'look @Me' });
    expect(result.current.unread).toBe(1);
    expect(notify).not.toHaveBeenCalled();

    setFocused(false);
    arrive({ mid: 'm2', text: 'again @Me' });
    expect(notify).toHaveBeenCalledWith('mention', 'Ada mentioned you', 'again @Me');
  });

  it('resets the title-bar badge on a room change, with chat off, and on clearing the view', () => {
    const { result, rerender } = mount();
    arrive({ mid: 'm1' });
    rerender({ roomId: 'room-2' });
    expect(result.current.unread).toBe(0);

    arrive({ mid: 'm2' });
    rerender({ roomId: 'room-2', enabled: false });
    expect(result.current.unread).toBe(0);

    rerender({ roomId: 'room-2' });
    arrive({ mid: 'm3' });
    act(() => result.current.clearView());
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
  });

  it('counts unfocused arrivals on the taskbar badge, and clears it on focus', () => {
    setFocused(false);
    const { rerender } = mount({ windowFocused: false });
    arrive({ mid: 'm1' });
    arrive({ mid: 'm2' });
    expect(setBadge).toHaveBeenLastCalledWith(2, 'badge:2');
    rerender({ windowFocused: true });
    expect(setBadge).toHaveBeenLastCalledWith(0, null);
  });

  it('shows no taskbar badge while its setting is off', () => {
    setFocused(false);
    mount({ windowFocused: false });
    arrive();
    act(() => writeSetting('badgeNotificationsEnabled', false));
    expect(setBadge).toHaveBeenLastCalledWith(0, null);
  });
});

describe('chat: images', () => {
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
    act(() => result.current.deleteLocal(result.current.room.messages[1].id));
    expect(images.args!.ownImages.size).toBe(0);
  });
});

describe('chat: our own messages', () => {
  it('echoes a message at once and sends it under the same id', () => {
    const { result } = mount();
    act(() => result.current.sendChat('  hello  ', 'm0'));
    const [echo] = result.current.room.messages;
    expect(echo).toEqual(expect.objectContaining({ userId: ME, senderName: 'Me', text: 'hello', self: true, replyTo: 'm0' }));
    expect(signaling.send).toHaveBeenCalledWith({ type: 'chat', text: 'hello', mid: echo.id, replyTo: 'm0' });
    expect(speakChat).toHaveBeenCalledWith(echo);
  });

  it('sends an image-only post, and nothing for an empty one', () => {
    const { result } = mount();
    act(() => result.current.sendChat('   '));
    act(() => result.current.sendChat('', undefined, IMAGE));
    expect(result.current.room.messages).toEqual([expect.objectContaining({ text: '', image: IMAGE })]);
    expect(signaling.send).toHaveBeenCalledTimes(1);
  });

  it('floats our own reaction and sends it, outside the log', () => {
    const { result } = mount();
    act(() => result.current.react('🎉'));
    expect(spawnFloat).toHaveBeenCalledWith('🎉', 'self', 'reaction');
    expect(signaling.send).toHaveBeenCalledWith({ type: 'chat', text: '🎉', reaction: true });
    expect(result.current.room.messages).toEqual([]);
  });

  it('deletes a message from this view only', () => {
    const { result } = mount();
    arrive({ mid: 'm1' });
    arrive({ mid: 'm2' });
    act(() => result.current.deleteLocal('m1'));
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['m2']);
    expect(signaling.send).not.toHaveBeenCalled();
  });
});

describe('chat: the Space channel', () => {
  const inSpace = (...peers: Peer[]): void =>
    presence.writePresence((s) => ({ ...s, spacePresence: peers.map((peer) => ({ peer, roomId: 'room-2' })) }));
  const emit = (msg: Record<string, unknown>): void =>
    act(() => {
      for (const fn of listeners) fn(msg as ServerMessage);
    });
  const replay = (mid: string, fields: Record<string, unknown> = {}) => ({
    userId: ADA.userId,
    mid,
    name: 'Ada',
    text: mid,
    ago: 10_000,
    ...fields,
  });

  beforeEach(() => inSpace(ADA));

  it('routes an arrival to the log of its scope, naming the sender from the Space', () => {
    presence.writePresence((s) => ({ ...s, peers: [] }));
    const { result } = mount();
    arrive({ mid: 'r1' });
    arrive({ mid: 's1', scope: 'space' });
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['r1']);
    expect(result.current.space.messages.map((m) => [m.id, m.senderName])).toEqual([['s1', 'Ada']]);
  });

  it('keeps a Space message quiet in a call, unless it names you, and never reads it aloud there', () => {
    mount();
    arrive({ mid: 's1', scope: 'space' });
    expect(playCue).not.toHaveBeenCalled();
    arrive({ mid: 's2', scope: 'space', text: 'look @Me' });
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
    expect(speakChat).not.toHaveBeenCalled();
  });

  it('plays the cue and reads a Space message aloud from the lobby', () => {
    const { result } = mount({ roomId: null });
    arrive({ mid: 's1', scope: 'space' });
    expect(playCue.mock.calls).toEqual([['chat']]);
    expect(speakChat).toHaveBeenCalledWith(result.current.space.messages[0]);
    expect(result.current.channel).toBe('space');
  });

  it('counts unread per channel, and a channel on screen counts only mentions', () => {
    writeSetting('chatVisible', true);
    const { result } = mount();
    arrive({ mid: 'r1' });
    arrive({ mid: 's1', scope: 'space' });
    expect(result.current.room.unread).toBe(0);
    expect(result.current.space.unread).toBe(1);
    arrive({ mid: 'r2', text: 'hey @Me' });
    expect(result.current.room.unread).toBe(1);
    expect(result.current.unread).toBe(2);

    act(() => result.current.setChannel('space'));
    expect(result.current).toMatchObject({ channel: 'space', space: { unread: 0 }, room: { unread: 1 }, unread: 1 });
  });

  it("holds a room on its own channel while the Space's chat is off, and stops counting Space unread", () => {
    const { result, rerender } = mount();
    act(() => result.current.setChannel('space'));
    arrive({ mid: 's1', scope: 'space' });
    rerender({ spaceChatOff: true });
    expect(result.current).toMatchObject({ channel: 'room', unread: 0 });
    act(() => result.current.sendChat('hello'));
    expect(signaling.send).toHaveBeenCalledWith(expect.not.objectContaining({ scope: 'space' }));
    rerender({ spaceChatOff: false });
    expect(result.current.channel).toBe('space');
  });

  it('opens the panel on the channel on screen, clearing only its badge', () => {
    const { result } = mount({ roomId: null });
    arrive({ mid: 's1', scope: 'space' });
    expect(result.current.unread).toBe(1);
    act(() => writeSetting('chatVisible', true));
    expect(result.current.unread).toBe(0);
  });

  it('sends and echoes on the channel on screen', () => {
    const { result } = mount();
    act(() => result.current.setChannel('space'));
    act(() => result.current.sendChat('hello'));
    expect(result.current.space.messages).toHaveLength(1);
    expect(result.current.room.messages).toEqual([]);
    expect(signaling.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat', text: 'hello', scope: 'space' }));

    act(() => result.current.deleteLocal(result.current.space.messages[0]!.id));
    expect(result.current.space.messages).toEqual([]);
  });

  it('empties the Space log on a Space change, but not on a room change', () => {
    const { result, rerender } = mount();
    arrive({ mid: 's1', scope: 'space' });
    rerender({ roomId: 'room-2' });
    expect(result.current.space.messages).toHaveLength(1);
    rerender({ roomId: 'room-2', spaceId: 'space-2' });
    expect(result.current.space.messages).toEqual([]);
  });

  it('merges a welcome replay into both logs without a cue, speech, badge or toast', () => {
    setFocused(false);
    const { result } = mount({ windowFocused: false });
    emit({
      type: 'welcome',
      recentSpaceChat: [replay('s1', { text: 'ping @Me' })],
      recentRoomChat: [replay('r1'), replay('r2', { userId: ME, name: 'Me', image: IMAGE })],
    });
    expect(result.current.space.messages).toEqual([expect.objectContaining({ id: 's1', senderName: 'Ada', self: false, mentioned: true })]);
    expect(result.current.room.messages.map((m) => [m.id, m.self])).toEqual([['r1', false], ['r2', true]]);
    expect(result.current.unread).toBe(0);
    expect(playCue).not.toHaveBeenCalled();
    expect(speakChat).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(setBadge).not.toHaveBeenLastCalledWith(1, expect.anything());
    expect(images.queueFromMessage).not.toHaveBeenCalled();
  });

  it("queues a replayed image from someone else's post, and keeps one copy of an id it already has", () => {
    const { result } = mount();
    arrive({ mid: 'r1' });
    const live = result.current.room.messages[0];
    emit({ type: 'welcome', recentRoomChat: [replay('r1', { ago: 60_000 }), replay('r2', { image: IMAGE, ago: 30_000 })] });
    // The live copy wins the duplicate, keeping its own arrival time.
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['r2', 'r1']);
    expect(result.current.room.messages[1]).toBe(live);
    expect(images.queueFromMessage).toHaveBeenCalledWith(IMAGE, ADA.userId);
  });

  it('ignores a replay while chat is off', () => {
    const { result } = mount({ enabled: false });
    emit({ type: 'welcome', recentSpaceChat: [replay('s1')], recentRoomChat: [replay('r1')] });
    expect(result.current).toMatchObject({ space: { messages: [] }, room: { messages: [] } });
  });

  it('keeps time order when the saved log resolves after a replay', async () => {
    const now = Date.now();
    const saved = (id: string, at: number): ChatMessage => ({ id, userId: ADA.userId, senderName: 'Ada', text: id, at, self: false });
    let answer!: (log: ChatMessage[]) => void;
    history.load.mockImplementation((_space: string, key: string) =>
      key === '__space__' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve([]),
    );
    const { result } = mount();
    emit({ type: 'welcome', recentSpaceChat: [replay('r1', { ago: 10_000 })] });
    await act(async () => answer([saved('h-new', now - 1000), saved('h-old', now - 60_000)]));
    expect(result.current.space.messages.map((m) => m.id)).toEqual(['h-old', 'r1', 'h-new']);
  });
});

describe('chat: whispers', () => {
  const BOB = { id: 'peer-bob', userId: 'user-bob', displayName: 'Bob', whispersOff: false } as Peer;
  const GUS = { id: 'peer-gus', userId: 'user-gus', displayName: 'Gus', whispersOff: false } as Peer;
  const ADA_KEY = JSON.stringify(['user-ada']);
  const whisper = (fields: Record<string, unknown> = {}): void =>
    act(() => {
      const msg = { type: 'whisper', from: ADA.id, userId: ADA.userId, to: [ME], text: 'psst', mid: 'w1', ...fields } as ServerMessage;
      for (const fn of listeners) fn(msg);
    });

  beforeEach(() =>
    presence.writePresence((s) => ({
      ...s,
      spacePresence: [
        { peer: { ...ADA, whispersOff: false }, roomId: 'room-1' },
        { peer: BOB, roomId: 'room-2' },
        { peer: GUS, roomId: null, leftAt: 1 },
      ],
    })),
  );

  it('files an arrival under its thread, previews it in the room, and alerts without reading it aloud', () => {
    const { result } = mount();
    whisper({ image: IMAGE });
    const [thread] = result.current.whispers.threads;
    expect(thread).toMatchObject({ key: ADA_KEY, members: ['user-ada'], unread: 1 });
    expect(thread!.messages[0]).toMatchObject({ id: 'w1', senderName: 'Ada', thread: ADA_KEY, shownIn: 'room-1' });
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['w1']);
    expect(result.current.unread).toBe(1);
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
    expect(speakChat).not.toHaveBeenCalled();
    expect(images.queueFromMessage).toHaveBeenCalledWith(IMAGE, ADA.userId);
  });

  it('keys a group whisper on everyone in it but us', () => {
    const { result } = mount();
    whisper({ to: [ME, 'user-bob'] });
    expect(result.current.whispers.threads[0]!.members).toEqual(['user-ada', 'user-bob']);
  });

  it('counts nothing for a preview on screen as it arrives', () => {
    writeSetting('chatVisible', true);
    const { result } = mount();
    whisper();
    expect(result.current.whispers.unread).toBe(0);
  });

  it('keeps a muted thread counted but silent', () => {
    writeSetting('whisperThreadPrefs', { [`space-1\0${ADA_KEY}`]: { muted: true } });
    setFocused(false);
    const { result } = mount();
    whisper();
    expect(result.current.whispers.unread).toBe(1);
    expect(playCue).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    writeSetting('whisperThreadPrefs', {});
  });

  it('toasts a whisper only while unfocused', () => {
    setFocused(false);
    mount();
    whisper();
    expect(notify).toHaveBeenCalledWith('whisper', 'Ada whispered you', 'psst');
  });

  it('drops whispers while chat is off, and tells peers it cannot be whispered', () => {
    const { result } = mount({ enabled: false });
    whisper();
    expect(result.current.whispers.threads).toEqual([]);
    expect(signaling.setMirror).toHaveBeenLastCalledWith('whisper-state', { off: true });
  });

  it('sends to every member, marking who it cannot reach, and previews our own line', () => {
    const { result } = mount();
    act(() => result.current.whispers.send(['user-bob', 'user-gus'], ' plan B '));
    const sent = signaling.send.mock.calls.map(([m]) => m).filter((m) => m.type === 'whisper');
    expect(sent).toEqual([{ type: 'whisper', to: ['user-bob', 'user-gus'], text: 'plan B', mid: expect.any(String) }]);
    expect(result.current.whispers.threads[0]!.messages[0]).toMatchObject({ self: true, undelivered: ['user-gus'], shownIn: 'room-1' });
    expect(result.current.room.messages).toHaveLength(1);
  });

  it('sends nothing when nobody in the thread can be reached', () => {
    const { result } = mount();
    act(() => result.current.whispers.send(['user-gus'], 'hello?'));
    expect(signaling.send.mock.calls.some(([m]) => m.type === 'whisper')).toBe(false);
    expect(result.current.whispers.threads).toEqual([]);
  });

  it('never sends a room line from the Whispers tab', () => {
    const { result } = mount();
    act(() => result.current.setChannel('whispers'));
    act(() => result.current.sendChat('oops'));
    expect(signaling.send).not.toHaveBeenCalled();
  });

  it('shows no preview where the room has chat off', () => {
    const { result } = mount({ roomChatOff: true });
    whisper();
    expect(result.current.room.messages).toEqual([]);
    expect(result.current.whispers.threads[0]!.messages[0]!.shownIn).toBeUndefined();
  });

  it('deletes the whisper when its preview is deleted', () => {
    const { result } = mount();
    whisper();
    act(() => result.current.deleteLocal('w1'));
    expect(result.current.whispers.threads).toEqual([]);
    expect(result.current.room.messages).toEqual([]);
  });

  it("restores a Space's saved threads, previews included", async () => {
    history.loadWhispers.mockResolvedValue({
      [ADA_KEY]: [{ id: 'old', userId: ADA.userId, senderName: 'Ada', text: 'earlier', at: 1, self: false, thread: ADA_KEY, shownIn: 'room-1' }],
    });
    const { result } = mount();
    await act(async () => {});
    expect(history.loadWhispers).toHaveBeenCalledWith('space-1');
    expect(result.current.whispers.threads[0]!.messages.map((m) => m.id)).toEqual(['old']);
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['old']);
  });
});
