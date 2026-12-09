// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { createElement } from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatRoll, rollFromSeed, type ChatImageMeta, type NonMirrorMessage, type ServerMessage } from '@chickadee/shared';
import { PEER_BOXES, type SeenPeer } from '../lib/peerBoxes';
import { SPACE_CHAT_KEY, type ChatMessage } from '../lib/chatTypes';
import { newIdentity, orderedIdentities } from '../lib/testIdentity';
import { fromBase64, lineAad, newSpaceKey, openInOrder, openLine, openRollBox, peerAad, publishedWhisperKey, reactionAad, sealBytes, sealLine, spaceLineKey, toBase64, whisperAad } from '../lib/chatCrypto';
import { resetToasts, readToasts } from '../lib/toasts';
import { whisperLogKey } from '../lib/whisper';
import { chatToastId } from '../lib/chatArrival';
import type { ChatImagesArgs } from './useChatImages';

const spawnFloat = vi.hoisted(() => vi.fn());
vi.mock('../lib/floatParticles', () => ({ spawn: spawnFloat }));
const playCue = vi.fn((..._a: unknown[]) => true);
const notify = vi.fn();
const speakChat = vi.fn();
vi.mock('../lib/sfx', () => ({ playCue: (...a: unknown[]) => playCue(...a) }));
vi.mock('../lib/notify', () => ({ notify: (...a: unknown[]) => notify(...a) }));
vi.mock('../lib/tts', () => ({ speakChat: (...a: unknown[]) => speakChat(...a) }));
const voiceable = vi.fn((_text: string) => false);
const enqueueVoiced = vi.fn();
vi.mock('../lib/voiceOut', () => ({
  voiceable: (text: string) => voiceable(text),
  enqueueVoiced: (text: string) => enqueueVoiced(text),
}));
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

const meId = await newIdentity();
const [adaId, bobId, gusId] = await orderedIdentities(3);
const ME = meId.userId;
const ADA_U = adaId.userId;
const BOB_U = bobId.userId;
const GUS_U = gusId.userId;
const ADA = { id: 'peer-ada', userId: ADA_U, displayName: 'Ada', voicePreference: 'female' } as SeenPeer;
const IMAGE: ChatImageMeta = { hash: 'a'.repeat(64), mime: 'image/webp', width: 10, height: 10, sizeBytes: 4 };
const history = { load: vi.fn(), loadWhispers: vi.fn(), save: vi.fn(), clear: vi.fn() };
const setBadge = vi.fn();
const closeToast = vi.fn();
type ToastAction = number | 'click' | { reply: string };
const toastListeners = new Set<(id: string, action: ToastAction) => void>();
/** A use of the OS toast shown under `id`, as main reports it. */
const pressToast = (id: string, action: ToastAction): void => act(() => toastListeners.forEach((fn) => fn(id, action)));

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic imports.
let useChat: typeof import('./useChat').useChat;
let ChatEngine: typeof import('./useChat').ChatEngine;
let liveChat: typeof import('../lib/liveChat');
let readSetting: typeof import('../lib/settings').readSetting;
let writeSetting: typeof import('../lib/settings').writeSetting;
let writeSettings: typeof import('../lib/settings').writeSettings;
let presence: typeof import('../lib/presence');
let room: typeof import('../lib/currentRoom');
let cipher: typeof import('../lib/spaceCipher');
let stopLayout: () => void;
let startPanelLayout: typeof import('../lib/panelLayout').startPanelLayout;

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: ME, identitySeed: meId.seed },
    saveSettings: vi.fn(),
    chatHistory: history,
    setBadge,
    notifications: {
      close: closeToast,
      onAction: (fn: (id: string, action: ToastAction) => void) => {
        toastListeners.add(fn);
        return () => {
          toastListeners.delete(fn);
        };
      },
    },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ useChat, ChatEngine } = await import('./useChat'));
  liveChat = await import('../lib/liveChat');
  ({ readSetting, writeSetting, writeSettings } = await import('../lib/settings'));
  presence = await import('../lib/presence');
  room = await import('../lib/currentRoom');
  cipher = await import('../lib/spaceCipher');
  startPanelLayout = (await import('../lib/panelLayout')).startPanelLayout;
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
type Args = Parameters<typeof useChat>[0];

function mount(props: Partial<Args> = {}) {
  // The cipher reads the room from its store, not from the hook's props.
  room.resetCurrentRoom();
  const roomId = 'roomId' in props ? props.roomId : 'room-1';
  if (roomId) room.joinRoom(roomId);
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
        windowFocused: true,
        ...p,
      }),
    { initialProps: props },
  );
}

const SPACE = 'space-1';
const ROOMS = ['room-1', 'room-2'].map((id) => ({ id, label: id, icon: 'i' }));
const KEY = newSpaceKey();

/** Lets every open and seal queued so far deliver: they all go through one chain. */
const flush = (): Promise<void> =>
  act(async () => {
    await new Promise<void>((resolve) => openInOrder(Promise.resolve(), () => resolve()));
  });

/** A chat line as the server relays it: sealed under the Space key, `userId` stamped from the connection, `mid` the sender's. */
async function sealed(fields: Record<string, unknown> = {}): Promise<ServerMessage> {
  const { text = 'hi', replyTo, image, rev, deleted, mid = 'm1', userId = ADA.userId, scope, spaceId = SPACE, channel, key = KEY, ...rest } = fields as Record<string, never>;
  const aad = lineAad(spaceId, channel ?? (scope === 'space' ? SPACE_CHAT_KEY : 'room-1'), mid, userId);
  const box = await sealLine(await spaceLineKey(key, spaceId), aad, {
    text,
    ...(replyTo ? { replyTo } : {}),
    ...(image ? { image } : {}),
    ...(rev ? { rev } : {}),
    ...(deleted ? { deleted } : {}),
  });
  return { type: 'chat', from: ADA.id, userId, mid, box, ...(scope ? { scope } : { room: channel ?? 'room-1' }), ...rest } as ServerMessage;
}

const deliver = (msg: ServerMessage): void => {
  for (const fn of listeners) fn(msg);
};

const arrive = async (fields: Record<string, unknown> = {}): Promise<void> => {
  const msg = await sealed(fields);
  act(() => deliver(msg));
  await flush();
};

const emit = async (msg: Record<string, unknown>): Promise<void> => {
  act(() => deliver(msg as ServerMessage));
  await flush();
};

/** A buffered line as a welcome carries it: a Space line unless `channel` names the room. */
const replay = async (mid: string, fields: Record<string, unknown> = {}) => {
  const { text = mid, image, channel = SPACE_CHAT_KEY, userId = ADA.userId, key = KEY, name = 'Ada', ...rest } = fields as Record<string, never>;
  const aad = lineAad(SPACE, channel, mid, userId);
  const box = await sealLine(await spaceLineKey(key, SPACE), aad, { text, ...(image ? { image } : {}) });
  const nameBox = await sealBytes(await spaceLineKey(key, SPACE), peerAad('name', SPACE, userId), PEER_BOXES.name.encode(name)!);
  return { userId, mid, nameBox, box, ago: 10_000, ...(channel === SPACE_CHAT_KEY ? {} : { room: channel }), ...rest };
};
const roomReplay = (mid: string, fields: Record<string, unknown> = {}) => replay(mid, { channel: 'room-1', ...fields });

const ROLL_SPEC = { count: 2, sides: 6, modifier: 0 };
const ROLL_BODY = { seed: toBase64(new Uint8Array(32).fill(5)), spec: ROLL_SPEC };
const ROLL_NONCE = toBase64(new Uint8Array(16).fill(7));

/** The dice a receiver rolls from `ROLL_BODY` and `ROLL_NONCE`. */
const rolledDice = async () => ({ spec: ROLL_SPEC, values: await rollFromSeed(ROLL_SPEC, fromBase64(ROLL_BODY.seed), fromBase64(ROLL_NONCE)) });

/** A roll as the server relays it: the roller's box sealed under the Space key, plus the server's nonce. */
async function sealedRoll(fields: Record<string, unknown> = {}): Promise<ServerMessage> {
  const { mid = 'roll1', userId = ADA.userId, scope, ...rest } = fields as Record<string, string>;
  const room = 'room' in fields ? (fields.room as string | undefined) : 'room-1';
  const aad = lineAad(SPACE, scope === 'space' ? SPACE_CHAT_KEY : room!, mid, userId, 'roll');
  const box = await sealLine(await spaceLineKey(KEY, SPACE), aad, ROLL_BODY);
  return { type: 'roll', from: ADA.id, userId, mid, box, nonce: ROLL_NONCE, ...(scope ? { scope } : { room }), ...rest } as ServerMessage;
}

/** A buffered roll as a welcome carries it. */
async function rollReplay(mid: string, ago = 5_000) {
  const { nameBox } = await roomReplay(mid);
  const box = await sealLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', mid, ADA.userId, 'roll'), ROLL_BODY);
  return { userId: ADA.userId, mid, room: 'room-1', nameBox, box, nonce: ROLL_NONCE, ago };
}

/** A reaction as the server relays it, sealed for `room` (the current one unless named). */
async function react(room = 'room-1'): Promise<void> {
  const box = await sealLine(await spaceLineKey(KEY, SPACE), reactionAad(SPACE, room, 'r0', ADA.userId), { text: '🎉' });
  act(() => deliver({ type: 'chat', from: ADA.id, userId: ADA.userId, mid: 'r0', reaction: true, box }));
  await flush();
}

/** The reaction the hook sent, opened as a receiver in `room-1` would open it. */
async function sentReaction(): Promise<string | undefined> {
  const [sent] = signaling.send.mock.calls.at(-1)!;
  if (sent.type !== 'chat' || !('reaction' in sent)) return undefined;
  return (await openLine(await spaceLineKey(KEY, SPACE), reactionAad(SPACE, 'room-1', sent.mid, ME), sent.box))?.text;
}

/** Whether the window has focus as an arrival lands (read then, not rendered). */
const setFocused = (focused: boolean): void => void vi.spyOn(document, 'hasFocus').mockReturnValue(focused);

beforeEach(() => {
  voiceable.mockReset().mockReturnValue(false);
  enqueueVoiced.mockReset();
  writeSettings({
    reactionsEnabled: true,
    chatVisible: false,
    chatHistoryPersist: true,
    whispersEnabled: true,
    whisperPreviews: true,
    taskbarBadge: 'all',
    activeSpaceId: SPACE,
    spaces: [{ id: SPACE, name: 'Space', rooms: ROOMS, spaceKey: KEY }],
  });
  stopLayout = startPanelLayout();
  resetToasts();
  cipher.resetUndecryptable();
  vi.clearAllMocks();
  history.load.mockResolvedValue({ messages: [] });
  history.loadWhispers.mockResolvedValue({});
  presence.resetPresence();
  presence.writePresence((s) => ({ ...s, peers: [ADA] }));
  setFocused(true);
});
afterEach(() => {
  cleanup();
  stopLayout();
  vi.restoreAllMocks();
});

describe('chat: arrivals', () => {
  it("logs an arrival under the sender's name and voice, and plays the chat cue", async () => {
    const { result } = mount();
    await arrive();
    expect(result.current.room.messages).toEqual([
      expect.objectContaining({
        id: 'm1',
        userId: ADA.userId,
        senderName: 'Ada',
        text: 'hi',
        self: false,
        voicePreference: 'female',
      }),
    ]);
    expect(playCue.mock.calls).toEqual([['chat']]);
    expect(speakChat).toHaveBeenCalledWith(result.current.room.messages[0], false);
  });

  it('flags an @-mention of us and plays the mention cue instead', async () => {
    const { result } = mount();
    await arrive({ text: 'look @Me' });
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
    expect(speakChat).toHaveBeenCalledWith(result.current.room.messages[0], true);
  });

  it('keeps the image a message carries', async () => {
    const { result } = mount();
    await arrive({ mid: 'm1', image: IMAGE });
    await arrive({ mid: 'm2' });
    expect(result.current.room.messages.map((m) => m.image)).toEqual([IMAGE, undefined]);
  });

  it('drops a message whole while chat is off: no log, cue, badge, toast or speech', async () => {
    setFocused(false);
    const { result } = mount({ enabled: false, windowFocused: false });
    await arrive({ text: 'look @Me' });
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
    expect(playCue).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(speakChat).not.toHaveBeenCalled();
    expect(setBadge).not.toHaveBeenCalledWith(1, expect.anything());
  });

  it('floats a reaction even with chat off, and never logs it', async () => {
    const { result } = mount({ enabled: false });
    await react();
    expect(spawnFloat).toHaveBeenCalledWith('🎉', ADA.id, 'reaction');
    expect(result.current.room.messages).toEqual([]);
  });

  it('drops a reaction while reactions are switched off here', async () => {
    writeSetting('reactionsEnabled', false);
    mount();
    await react();
    expect(spawnFloat).not.toHaveBeenCalled();
  });

  it('drops a reaction sealed for another room, silently', async () => {
    mount();
    await react('room-2');
    expect(spawnFloat).not.toHaveBeenCalled();
    expect(readToasts()).toEqual([]);
  });

  it('empties the room log on a room change', async () => {
    const { result, rerender } = mount();
    await arrive();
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
    let answer!: (log: { messages: ChatMessage[] }) => void;
    history.load.mockImplementation((_space: string, key: string) =>
      key === 'room-1' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ messages: [] }),
    );
    const { result } = mount();
    await arrive({ mid: 'm2' });
    await act(async () => answer({ messages: [saved('h1'), saved('h1')] }));
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['h1', 'm2']);
  });

  it('probes the cache for the images in a restored log', async () => {
    history.load.mockImplementation(async (_space: string, key: string) => ({ messages: key === 'room-1' ? [saved('h1', { image: IMAGE })] : [] }));
    mount();
    await act(async () => {});
    expect(images.probe).toHaveBeenLastCalledWith([IMAGE]);
  });

  it('empties the log and its badge when history is switched off, since that erased it', async () => {
    const { result } = mount();
    await arrive();
    act(() => writeSetting('chatHistoryPersist', false));
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
  });

  it("erases another room's stored log alone, and this room's live log with its own", async () => {
    const { result } = mount();
    await arrive();
    act(() => result.current.clearLog('room-2'));
    expect(history.clear).toHaveBeenLastCalledWith({ spaceId: 'space-1', roomId: 'room-2' });
    expect(result.current.room.messages).toHaveLength(1);

    act(() => result.current.clearLog('room-1'));
    expect(history.clear).toHaveBeenLastCalledWith({ spaceId: 'space-1', roomId: 'room-1' });
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
  });
});

describe('chat: badges and the mention toast', () => {
  it('counts what arrives while the panel is closed, until any opening of it', async () => {
    const { result } = mount();
    await arrive({ mid: 'm1' });
    await arrive({ mid: 'm2' });
    expect(result.current.unread).toBe(2);
    // The button, the keybind and "/" all open the panel through this one write.
    act(() => writeSetting('chatVisible', true));
    expect(result.current.unread).toBe(0);
    await arrive({ mid: 'm3' });
    expect(result.current.unread).toBe(0);
  });

  it('counts a mention even with the panel open, and toasts it only while unfocused', async () => {
    writeSetting('chatVisible', true);
    const { result } = mount();
    await arrive({ mid: 'm1', text: 'look @Me' });
    expect(result.current.unread).toBe(1);
    expect(notify).not.toHaveBeenCalled();

    setFocused(false);
    await arrive({ mid: 'm2', text: 'again @Me' });
    expect(notify).toHaveBeenCalledWith('mention', 'Ada mentioned you', 'again @Me', { id: chatToastId(SPACE, 'room-1', 'm2') });
  });

  it("opens a mention toast's channel at its line, only while its Space and room are open", () => {
    const { result } = mount();
    act(() => result.current.setChannel('whispers'));
    pressToast(chatToastId('space-2', SPACE_CHAT_KEY, 'm1'), 'click');
    pressToast(chatToastId(SPACE, 'room-2', 'm1'), 'click');
    expect(result.current.channel).toBe('whispers');
    expect(readSetting('chatVisible')).toBe(false);

    pressToast(chatToastId(SPACE, SPACE_CHAT_KEY, 'm1'), 'click');
    expect(readSetting('chatVisible')).toBe(true);
    expect(result.current).toMatchObject({ channel: 'space', revealId: 'm1' });
    pressToast(chatToastId(SPACE, 'room-1', 'm2'), 'click');
    expect(result.current).toMatchObject({ channel: 'room', revealId: 'm2' });
  });

  it('resets the title-bar badge on a room change, with chat off, and on clearing the view', async () => {
    const { result, rerender } = mount();
    await arrive({ mid: 'm1' });
    rerender({ roomId: 'room-2' });
    expect(result.current.unread).toBe(0);

    await arrive({ mid: 'm2' });
    rerender({ roomId: 'room-2', enabled: false });
    expect(result.current.unread).toBe(0);

    rerender({ roomId: 'room-2' });
    await arrive({ mid: 'm3' });
    act(() => result.current.clearView());
    expect(result.current).toMatchObject({ room: { messages: [], unread: 0 }, unread: 0 });
  });

  it('counts unfocused arrivals on the taskbar badge, and clears it on focus', async () => {
    setFocused(false);
    const { rerender } = mount({ windowFocused: false });
    await arrive({ mid: 'm1' });
    await arrive({ mid: 'm2' });
    expect(setBadge).toHaveBeenLastCalledWith(2, 'badge:2');
    rerender({ windowFocused: true });
    expect(setBadge).toHaveBeenLastCalledWith(0, null);
  });

  it('shows no taskbar badge while its setting is off', async () => {
    setFocused(false);
    mount({ windowFocused: false });
    await arrive();
    act(() => writeSetting('taskbarBadge', 'off'));
    expect(setBadge).toHaveBeenLastCalledWith(0, null);
  });
});

describe('chat: images', () => {
  it('queues an arriving image for download from its sender', async () => {
    mount();
    await arrive({ image: IMAGE });
    expect(images.queueFromMessage).toHaveBeenCalledWith(IMAGE, ADA.userId);
  });

  it('serves only images it posted, and only while they are in the log', async () => {
    const { result } = mount();
    await arrive({ image: { ...IMAGE, hash: 'b'.repeat(64) } });
    act(() => result.current.sendChat('room', '', undefined, IMAGE));
    await flush();
    expect([...images.args!.ownImages.keys()]).toEqual([IMAGE.hash]);
    act(() => result.current.deleteLocal(result.current.room.messages[1].id));
    expect(images.args!.ownImages.size).toBe(0);
  });
});

describe('chat: our own messages', () => {
  it('echoes a message at once and sends it under the same id', async () => {
    const { result } = mount();
    act(() => result.current.sendChat('room', '  hello  ', 'm0'));
    const [echo] = result.current.room.messages;
    expect(echo).toEqual(expect.objectContaining({ userId: ME, senderName: 'Me', text: 'hello', self: true, replyTo: 'm0' }));
    expect(speakChat).toHaveBeenCalledWith(echo);
    await flush();
    // Only the box leaves: what it holds opens under the Space key, bound to this line's id and sender.
    expect(signaling.send).toHaveBeenCalledTimes(1);
    const [sent] = signaling.send.mock.calls[0]!;
    expect(sent).toEqual({ type: 'chat', mid: echo.id, box: expect.any(String) });
    const { box } = sent as { box: string };
    expect(await openLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', echo.id, ME), box)).toEqual({ text: 'hello', replyTo: 'm0', at: expect.any(Number) });
  });

  it('voices an admitted room line: flags it, queues it, and does not read it aloud too', async () => {
    voiceable.mockReturnValue(true);
    const { result } = mount();
    act(() => result.current.sendChat('room', '  hello  '));
    const [echo] = result.current.room.messages;
    expect(enqueueVoiced).toHaveBeenCalledWith('hello');
    expect(speakChat).not.toHaveBeenCalled();
    await flush();
    const { box } = signaling.send.mock.calls[0]![0] as { box: string };
    expect(await openLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', echo.id, ME), box)).toEqual({ text: 'hello', voiced: true, at: expect.any(Number) });
  });

  it('never voices a Space line, which is not in the call', async () => {
    voiceable.mockReturnValue(true);
    const { result } = mount();
    act(() => result.current.sendChat('space', 'hello'));
    expect(enqueueVoiced).not.toHaveBeenCalled();
    expect(speakChat).toHaveBeenCalledWith(result.current.space.messages[0]);
    await flush();
  });

  it('sends an image-only post, and nothing for an empty one', async () => {
    const { result } = mount();
    act(() => result.current.sendChat('room', '   '));
    act(() => result.current.sendChat('room', '', undefined, IMAGE));
    await flush();
    expect(result.current.room.messages).toEqual([expect.objectContaining({ text: '', image: IMAGE })]);
    expect(signaling.send).toHaveBeenCalledTimes(1);
  });

  it('floats our own reaction and sends it sealed for the room, outside the log', async () => {
    const { result } = mount();
    act(() => result.current.react('🎉'));
    await flush();
    expect(spawnFloat).toHaveBeenCalledWith('🎉', 'self', 'reaction');
    expect(await sentReaction()).toBe('🎉');
    expect(result.current.room.messages).toEqual([]);
  });

  it('drops a reaction sent within 600 ms of the last one', async () => {
    const { result } = mount();
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    act(() => result.current.react('🎉'));
    now.mockReturnValue(10_599);
    act(() => result.current.react('🔥'));
    now.mockReturnValue(10_600);
    act(() => result.current.react('👍'));
    now.mockRestore();
    await flush();
    expect(signaling.send).toHaveBeenCalledTimes(2);
    expect(await sentReaction()).toBe('👍');
    expect(spawnFloat).toHaveBeenCalledTimes(2);
  });

  it('deletes a message from this view only', async () => {
    const { result } = mount();
    await arrive({ mid: 'm1' });
    await arrive({ mid: 'm2' });
    act(() => result.current.deleteLocal('m1'));
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['m2']);
    expect(signaling.send).not.toHaveBeenCalled();
  });
});

describe('chat: edit and delete', () => {
  const sentChat = (): { mid: string; box: string; edit?: true; scope?: string }[] =>
    signaling.send.mock.calls.map(([m]) => m).filter((m) => m.type === 'chat') as never;

  it('edits our own line under the same mid with edit: true and updates the row', async () => {
    const { result } = mount();
    act(() => result.current.sendChat('room', 'hello', 'm0'));
    await flush();
    const [echo] = result.current.room.messages;
    act(() => result.current.revise('room', echo!, ' fixed '));
    expect(result.current.room.messages[0]).toMatchObject({ id: echo!.id, text: 'fixed', rev: 1, replyTo: 'm0', at: echo!.at });
    await flush();
    const [, edit] = sentChat();
    expect(edit).toEqual({ type: 'chat', mid: echo!.id, box: expect.any(String), edit: true });
    expect(await openLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', echo!.id, ME), edit!.box)).toEqual({ text: 'fixed', replyTo: 'm0', rev: 1, at: expect.any(Number) });
  });

  it('refuses an empty or unchanged edit', async () => {
    const { result } = mount();
    act(() => result.current.sendChat('room', 'hello'));
    await flush();
    act(() => result.current.revise('room', result.current.room.messages[0]!, '  '));
    act(() => result.current.revise('room', result.current.room.messages[0]!, 'hello'));
    await flush();
    expect(sentChat()).toHaveLength(1);
  });

  it('deletes our own line for everyone and hides the row', async () => {
    const { result } = mount();
    act(() => result.current.sendChat('space', 'hello'));
    await flush();
    act(() => result.current.revise('space', result.current.space.messages[0]!, null));
    expect(result.current.space.messages).toEqual([]);
    await flush();
    const [, del] = sentChat();
    expect(del).toMatchObject({ edit: true, scope: 'space' });
    expect(await openLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, SPACE_CHAT_KEY, del!.mid, ME), del!.box)).toEqual({ text: '', rev: 1, deleted: true });
  });

  it("applies the author's inbound edit silently", async () => {
    const { result } = mount();
    await arrive();
    vi.clearAllMocks();
    await arrive({ text: 'changed', rev: 1, edit: true });
    expect(result.current.room.messages).toHaveLength(1);
    expect(result.current.room.messages[0]).toMatchObject({ text: 'changed', rev: 1 });
    expect(result.current.room.unread).toBe(1);
    expect(playCue).not.toHaveBeenCalled();
    expect(speakChat).not.toHaveBeenCalled();
  });

  it('ignores an inbound edit naming another user', async () => {
    const { result } = mount();
    await arrive();
    await arrive({ text: 'forged', rev: 1, edit: true, userId: 'user-eve' });
    expect(result.current.room.messages[0]!.text).toBe('hi');
  });

  it('hides an inbound delete, and a replayed tombstone merged after a restored original keeps it hidden', async () => {
    let answer!: (log: { messages: ChatMessage[] }) => void;
    history.load.mockImplementation((_space: string, key: string) => (key === SPACE_CHAT_KEY ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ messages: [] })));
    const { result } = mount();
    await arrive({ mid: 'm2', scope: 'space', text: 'x' });
    await arrive({ mid: 'm2', scope: 'space', text: '', rev: 1, deleted: true, edit: true });
    expect(result.current.space.messages).toEqual([]);
    await act(async () => answer({ messages: [{ id: 'm2', userId: ADA.userId, senderName: 'Ada', text: 'x', at: 0, self: false }] }));
    expect(result.current.space.messages).toEqual([]);
  });
});

describe('chat: the Space channel', () => {
  const inSpace = (...peers: SeenPeer[]): void =>
    presence.writePresence((s) => ({ ...s, spacePresence: peers.map((peer) => ({ peer, roomId: 'room-2' })) }));

  beforeEach(() => inSpace(ADA));

  it('routes an arrival to the log of its scope, naming the sender from the Space', async () => {
    presence.writePresence((s) => ({ ...s, peers: [] }));
    const { result } = mount();
    await arrive({ mid: 'r1' });
    await arrive({ mid: 's1', scope: 'space' });
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['r1']);
    expect(result.current.space.messages.map((m) => [m.id, m.senderName])).toEqual([['s1', 'Ada']]);
  });

  it('keeps a Space message quiet in a call, unless it names you, and never reads it aloud there', async () => {
    mount();
    await arrive({ mid: 's1', scope: 'space' });
    expect(playCue).not.toHaveBeenCalled();
    await arrive({ mid: 's2', scope: 'space', text: 'look @Me' });
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
    expect(speakChat).not.toHaveBeenCalled();
  });

  it('plays the cue and reads a Space message aloud from the lobby', async () => {
    const { result } = mount({ roomId: null });
    await arrive({ mid: 's1', scope: 'space' });
    expect(playCue.mock.calls).toEqual([['chat']]);
    expect(speakChat).toHaveBeenCalledWith(result.current.space.messages[0], false);
    expect(result.current.channel).toBe('space');
  });

  it('counts unread per channel, and a channel on screen counts only mentions', async () => {
    writeSetting('chatVisible', true);
    const { result } = mount();
    await arrive({ mid: 'r1' });
    await arrive({ mid: 's1', scope: 'space' });
    expect(result.current.room.unread).toBe(0);
    expect(result.current.space.unread).toBe(1);
    await arrive({ mid: 'r2', text: 'hey @Me' });
    expect(result.current.room.unread).toBe(1);
    expect(result.current.unread).toBe(2);

    act(() => result.current.setChannel('space'));
    expect(result.current).toMatchObject({ channel: 'space', space: { unread: 0 }, room: { unread: 1 }, unread: 1 });
  });

  it("holds a room on its own channel while the Space's chat is off, and stops counting Space unread", async () => {
    const { result, rerender } = mount();
    act(() => result.current.setChannel('space'));
    await arrive({ mid: 's1', scope: 'space' });
    rerender({ spaceChatOff: true });
    expect(result.current).toMatchObject({ channel: 'room', unread: 0 });
    act(() => result.current.sendChat('room', 'hello'));
    await flush();
    expect(signaling.send).toHaveBeenCalledWith(expect.not.objectContaining({ scope: 'space' }));
    rerender({ spaceChatOff: false });
    expect(result.current.channel).toBe('space');
  });

  it('opens the panel on the channel on screen, clearing only its badge', async () => {
    const { result } = mount({ roomId: null });
    await arrive({ mid: 's1', scope: 'space' });
    expect(result.current.unread).toBe(1);
    act(() => writeSetting('chatVisible', true));
    expect(result.current.unread).toBe(0);
  });

  it('sends and echoes on the channel on screen', async () => {
    const { result } = mount();
    act(() => result.current.setChannel('space'));
    act(() => result.current.sendChat('space', 'hello'));
    expect(result.current.space.messages).toHaveLength(1);
    expect(result.current.room.messages).toEqual([]);
    await flush();
    expect(signaling.send).toHaveBeenCalledWith({ type: 'chat', mid: result.current.space.messages[0]!.id, box: expect.any(String), scope: 'space' });

    act(() => result.current.deleteLocal(result.current.space.messages[0]!.id));
    expect(result.current.space.messages).toEqual([]);
  });

  it('empties the Space log on a Space change, but not on a room change', async () => {
    const { result, rerender } = mount();
    await arrive({ mid: 's1', scope: 'space' });
    rerender({ roomId: 'room-2' });
    expect(result.current.space.messages).toHaveLength(1);
    rerender({ roomId: 'room-2', spaceId: 'space-2' });
    expect(result.current.space.messages).toEqual([]);
  });

  it('merges a welcome replay into both logs without a cue, speech, badge or toast', async () => {
    setFocused(false);
    const { result } = mount({ windowFocused: false });
    await emit({
      type: 'welcome',
      recentSpaceChat: [await replay('s1', { text: 'ping @Me' })],
      recentRoomChat: [await roomReplay('r1'), await roomReplay('r2', { userId: ME, name: 'Me', image: IMAGE })],
    });
    expect(result.current.space.messages).toEqual([expect.objectContaining({ id: 's1', senderName: 'Ada', self: false })]);
    expect(result.current.room.messages.map((m) => [m.id, m.self])).toEqual([['r1', false], ['r2', true]]);
    expect(result.current.unread).toBe(0);
    expect(playCue).not.toHaveBeenCalled();
    expect(speakChat).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(setBadge).not.toHaveBeenLastCalledWith(1, expect.anything());
    expect(images.queueFromMessage).not.toHaveBeenCalled();
  });

  it("queues a replayed image from someone else's post, and keeps one copy of an id it already has", async () => {
    const { result } = mount();
    await arrive({ mid: 'r1' });
    const live = result.current.room.messages[0];
    await emit({ type: 'welcome', recentRoomChat: [await roomReplay('r1', { ago: 60_000 }), await roomReplay('r2', { image: IMAGE, ago: 30_000 })] });
    // The live copy wins the duplicate, keeping its own arrival time.
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['r2', 'r1']);
    expect(result.current.room.messages[1]).toBe(live);
    expect(images.queueFromMessage).toHaveBeenCalledWith(IMAGE, ADA.userId);
  });

  it('ignores a replay while chat is off', async () => {
    const { result } = mount({ enabled: false });
    await emit({ type: 'welcome', recentSpaceChat: [await replay('s1')], recentRoomChat: [await roomReplay('r1')] });
    expect(result.current).toMatchObject({ space: { messages: [] }, room: { messages: [] } });
  });

  it('keeps time order when the saved log resolves after a replay', async () => {
    const now = Date.now();
    const saved = (id: string, at: number): ChatMessage => ({ id, userId: ADA.userId, senderName: 'Ada', text: id, at, self: false });
    let answer!: (log: { messages: ChatMessage[] }) => void;
    history.load.mockImplementation((_space: string, key: string) =>
      key === '__space__' ? new Promise((resolve) => (answer = resolve)) : Promise.resolve({ messages: [] }),
    );
    const { result } = mount();
    await emit({ type: 'welcome', recentSpaceChat: [await replay('r1', { ago: 10_000 })] });
    await act(async () => answer({ messages: [saved('h-new', now - 1000), saved('h-old', now - 60_000)] }));
    expect(result.current.space.messages.map((m) => m.id)).toEqual(['h-old', 'r1', 'h-new']);
  });
});

describe('chat: whispers', () => {
  const BOB = { id: 'peer-bob', userId: BOB_U, displayName: 'Bob', whispersOff: false } as SeenPeer;
  const GUS = { id: 'peer-gus', userId: GUS_U, displayName: 'Gus', whispersOff: false } as SeenPeer;
  const ADA_KEY = JSON.stringify([ADA_U]);
  const SELF_SESSION = 'peer-me';
  /** The others' clients: their own copy of the module, so their own identity, apart from the one under test. */
  let others: typeof import('../lib/chatCrypto');
  let mine: string;
  let published: Record<string, string>;

  beforeAll(async () => {
    vi.resetModules();
    others = await import('../lib/chatCrypto');
    mine = await publishedWhisperKey(KEY, SPACE, meId);
  });

  it('keeps the To row across a channel switch, and empties it for another Space', () => {
    const { result, rerender } = mount();
    act(() => result.current.whispers.setTo([ADA_U]));
    act(() => result.current.setChannel('space'));
    act(() => result.current.setChannel('room'));
    expect(result.current.whispers.to).toEqual([ADA_U]);
    rerender({ spaceId: 'space-2' });
    expect(result.current.whispers.to).toEqual([]);
  });

  beforeEach(async () => {
    published = {};
    for (const id of [adaId, bobId, gusId]) published[id.userId] = await others.publishedWhisperKey(KEY, SPACE, id);
    presence.writePresence((s) => ({
      ...s,
      selfId: SELF_SESSION,
      spacePresence: [
        { peer: { ...ADA, whispersOff: false, whisperKey: published[ADA_U]!, status: 'online' }, roomId: 'room-1' },
        { peer: { ...BOB, whisperKey: published[BOB_U]!, status: 'online' }, roomId: 'room-2' },
        { peer: { ...GUS, whisperKey: published[GUS_U]!, status: 'online' }, roomId: null, leftAt: 1 },
      ],
    }));
    // Reach waits on the keys' verification, which lands asynchronously.
    await vi.waitFor(() => expect([cipher.whisperReach(ADA_U).reachable, cipher.whisperReach(BOB_U).reachable]).toEqual([true, true]));
  });

  /** A whisper as Ada's client seals it to us, and the server relays it. */
  async function whisperFromAda(fields: Record<string, unknown> = {}): Promise<ServerMessage> {
    const { text = 'psst', replyTo, image, rev, deleted, mid = 'w1', to = [ME], userId = ADA_U, wrapFor = SELF_SESSION, ...rest } = fields as Record<string, never>;
    const me = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
    const body = { text, ...(replyTo ? { replyTo } : {}), ...(image ? { image } : {}), ...(rev ? { rev } : {}), ...(deleted ? { deleted } : {}) };
    const sealed = await others.sealWhisper(SPACE, mid, whisperAad(SPACE, mid, ADA_U, to), body, [{ sessionId: wrapFor, key: me!, published: mine }]);
    return { type: 'whisper', from: ADA.id, userId, to, mid, ...sealed, ...rest } as ServerMessage;
  }
  const whisper = async (fields: Record<string, unknown> = {}): Promise<void> => {
    const msg = await whisperFromAda(fields);
    act(() => deliver(msg));
    await flush();
  };

  it('files an arrival under its thread, previews it in the room, and alerts without reading it aloud', async () => {
    const { result } = mount();
    await whisper({ image: IMAGE });
    const [thread] = result.current.whispers.threads;
    expect(thread).toMatchObject({ key: ADA_KEY, members: [ADA_U], unread: 1 });
    expect(thread!.messages[0]).toMatchObject({ id: 'w1', senderName: 'Ada', thread: ADA_KEY, shownIn: 'room-1', text: 'psst' });
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['w1']);
    expect(result.current.unread).toBe(1);
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
    expect(speakChat).not.toHaveBeenCalled();
    expect(images.queueFromMessage).toHaveBeenCalledWith(IMAGE, ADA.userId);
  });

  it('keys a group whisper on everyone in it but us', async () => {
    const { result } = mount();
    await whisper({ to: [ME, BOB_U] });
    expect(result.current.whispers.threads[0]!.members).toEqual([ADA_U, BOB_U]);
  });

  it('counts nothing for a preview on screen as it arrives', async () => {
    writeSetting('chatVisible', true);
    const { result } = mount();
    await whisper();
    expect(result.current.whispers.unread).toBe(0);
  });

  it('keeps a muted thread counted but silent', async () => {
    writeSetting('whisperThreadPrefs', { [`space-1\0${ADA_KEY}`]: { muted: true } });
    setFocused(false);
    const { result } = mount();
    await whisper();
    expect(result.current.whispers.unread).toBe(1);
    expect(playCue).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    writeSetting('whisperThreadPrefs', {});
  });

  it("closes a thread at its last shown line, not at a line deleted for everyone", async () => {
    const { result } = mount();
    await whisper({ mid: 'w1' });
    const shownAt = result.current.whispers.threads[0]!.messages[0]!.at;
    await whisper({ mid: 'w2' });
    await whisper({ mid: 'w2', text: '', rev: 1, deleted: true, edit: true });
    act(() => result.current.whispers.closeThread(ADA_KEY));
    expect(readSetting('whisperThreadPrefs')[`space-1 ${ADA_KEY}`]?.closedAt).toBe(shownAt);
    writeSetting('whisperThreadPrefs', {});
  });

  it('toasts a whisper only while unfocused, from the opened text, named by its Space and thread, with a reply box', async () => {
    setFocused(false);
    mount();
    await whisper();
    expect(notify).toHaveBeenCalledWith('whisper', 'Ada whispered you', 'psst', { id: chatToastId(SPACE, whisperLogKey(ADA_KEY)), reply: 'Reply' });
  });

  it("withdraws a thread's toast once the thread is on screen in a focused window", async () => {
    writeSetting('chatVisible', true);
    setFocused(false);
    const { result, rerender } = mount({ windowFocused: false });
    await whisper();
    act(() => result.current.openThread(ADA_KEY));
    expect(closeToast).not.toHaveBeenCalled();
    rerender({ windowFocused: true });
    expect(closeToast.mock.calls).toEqual([[chatToastId(SPACE, whisperLogKey(ADA_KEY))]]);
  });

  it('drops whispers while chat is off, and tells peers it cannot be whispered while still proving its key', async () => {
    const { result } = mount({ enabled: false });
    await whisper();
    expect(result.current.whispers.threads).toEqual([]);
    await vi.waitFor(() => expect(signaling.setMirror).toHaveBeenLastCalledWith('whisper-state', { off: true, key: mine }));
  });

  it('turning whispers off and on keeps the key published throughout', async () => {
    mount();
    await vi.waitFor(() => expect(signaling.setMirror).toHaveBeenLastCalledWith('whisper-state', { off: false, key: mine }));
    signaling.setMirror.mockClear();
    act(() => writeSetting('whispersEnabled', false));
    act(() => writeSetting('whispersEnabled', true));
    expect(signaling.setMirror.mock.calls.filter(([type]) => type === 'whisper-state')).toEqual([
      ['whisper-state', { off: true, key: mine }],
      ['whisper-state', { off: false, key: mine }],
    ]);
  });

  it('drops whispers with only whispers off, keeps chat, and leaves the Whispers tab', async () => {
    writeSetting('whispersEnabled', false);
    const { result } = mount();
    act(() => result.current.setChannel('whispers'));
    await whisper();
    expect(result.current.whispers.threads).toEqual([]);
    expect(result.current.channel).toBe('room');
    await vi.waitFor(() => expect(signaling.setMirror).toHaveBeenLastCalledWith('whisper-state', { off: true, key: mine }));
    act(() => result.current.sendChat('room', 'still here'));
    expect(result.current.room.messages.map((m) => m.text)).toEqual(['still here']);
  });

  it('keeps a whisper out of the room log, and counted, with previews off', async () => {
    writeSetting('whisperPreviews', false);
    writeSetting('chatVisible', true);
    const { result } = mount();
    await whisper();
    expect(result.current.room.messages).toEqual([]);
    expect(result.current.whispers.threads[0]!.messages[0]!.shownIn).toBeUndefined();
    expect(result.current.whispers.unread).toBe(1);
  });

  it('publishes its whisper key once the Space key has MAC\'d it, and none without a Space key', async () => {
    mount();
    expect(signaling.setMirror).toHaveBeenCalledWith('whisper-state', { off: false, key: '' });
    await vi.waitFor(() => expect(signaling.setMirror).toHaveBeenLastCalledWith('whisper-state', { off: false, key: mine }));
    cleanup();
    signaling.setMirror.mockClear();
    writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]);
    mount();
    await act(async () => {});
    expect(signaling.setMirror.mock.calls.filter(([type]) => type === 'whisper-state')).toEqual([['whisper-state', { off: false, key: '' }]]);
  });

  it('drops a whisper it cannot open, with one toast: a changed recipient list or an unverifiable key', async () => {
    const { result } = mount();
    await whisper({ wrapFor: 'peer-other' });
    const sealed = (await whisperFromAda({ mid: 'w2' })) as Extract<ServerMessage, { type: 'whisper' }>;
    act(() => deliver({ ...sealed, to: [ME, BOB_U] }));
    await flush();
    presence.writePresence((s) => ({
      ...s,
      spacePresence: s.spacePresence.map((p) => (p.peer.userId === ADA_U ? { ...p, peer: { ...p.peer, whisperKey: published[BOB_U]! } } : p)),
    }));
    await whisper({ mid: 'w3' });
    expect(result.current.whispers.threads).toEqual([]);
    expect(readToasts().map((t) => t.text)).toEqual(["Some messages couldn't be decrypted: they were sent with a different invite code."]);
  });

  it('drops a whisper with no key wrapped for our session without a toast', async () => {
    const { result } = mount();
    await whisper({ wrapFor: 'peer-other' });
    expect(result.current.whispers.threads).toEqual([]);
    expect(readToasts()).toEqual([]);
  });

  it("marks a member whose whisper key fails verification undelivered on the sender's line", async () => {
    presence.writePresence((s) => ({
      ...s,
      spacePresence: s.spacePresence.map((p) => (p.peer.userId === BOB_U ? { ...p, peer: { ...p.peer, whisperKey: published[ADA_U]! } } : p)),
    }));
    const { result } = mount();
    act(() => result.current.whispers.send([ADA_U, BOB_U], 'hi'));
    expect(result.current.whispers.threads[0]!.messages[0]).toMatchObject({ undelivered: [BOB_U] });
    await flush();
    const sent = signaling.send.mock.calls.map(([m]) => m).filter((m) => m.type === 'whisper');
    expect(Object.keys((sent[0] as { keys: object }).keys)).toEqual(['peer-ada']);
  });

  it("lands a whisper roll in its thread with a whisper's alerts and as the /r target, and our echo silently, undelivered for an offline member", async () => {
    const { result } = mount();
    const dice = await rolledDice();
    const me = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
    const wrapped = await others.sealWhisper(SPACE, 'wr1', whisperAad(SPACE, 'wr1', ADA_U, [ME], 'whisper-roll'), ROLL_BODY, [{ sessionId: SELF_SESSION, key: me!, published: mine }]);
    await emit({ type: 'roll', from: ADA.id, userId: ADA_U, mid: 'wr1', nonce: ROLL_NONCE, to: [ME], ...wrapped });
    expect(result.current.whispers.threads[0]).toMatchObject({ key: ADA_KEY, unread: 1 });
    expect(result.current.whispers.threads[0]!.messages[0]).toMatchObject({ id: 'wr1', thread: ADA_KEY, roll: dice, self: false });
    expect(result.current.whispers.lastReceived).toBe(ADA_KEY);
    expect(playCue.mock.calls).toEqual([['chat-mention']]);
    vi.clearAllMocks();
    act(() => void result.current.roll(ROLL_SPEC, { to: [ADA_U, GUS_U] }));
    await flush();
    const sent = signaling.send.mock.calls.map(([m]) => m).find((m) => m.type === 'roll')!;
    expect(sent).toMatchObject({ mid: expect.any(String), to: [ADA_U, GUS_U], keys: { 'peer-ada': expect.any(String) } });
    expect(sent).not.toHaveProperty('spec');
    await emit({ type: 'roll', from: SELF_SESSION, userId: ME, mid: (sent as { mid: string }).mid, box: (sent as { box: string }).box, nonce: ROLL_NONCE, to: [ADA_U, GUS_U], keys: {} });
    const key = JSON.stringify([ADA_U, GUS_U]);
    const thread = result.current.whispers.threads.find((t) => t.key === key)!;
    expect(thread.messages[0]).toMatchObject({ id: (sent as { mid: string }).mid, self: true, roll: { spec: ROLL_SPEC }, undelivered: [GUS_U] });
    expect(thread.messages[0]!.roll!.values).toHaveLength(2);
    expect(thread.unread).toBe(0);
    expect(playCue).not.toHaveBeenCalled();
  });

  it('edits our own whisper under the same mid with edit: true, keeping undelivered, and deletes it for the thread', async () => {
    const { result } = mount();
    act(() => result.current.whispers.send([BOB_U, GUS_U], 'plan B'));
    await flush();
    const [mine0] = result.current.whispers.threads[0]!.messages;
    act(() => result.current.whispers.revise(mine0!, 'plan C'));
    expect(result.current.whispers.threads[0]!.messages[0]).toMatchObject({ id: mine0!.id, text: 'plan C', rev: 1, undelivered: [GUS_U] });
    await flush();
    const sent = signaling.send.mock.calls.map(([m]) => m).filter((m) => m.type === 'whisper');
    expect(sent[1]).toMatchObject({ type: 'whisper', mid: mine0!.id, to: [BOB_U, GUS_U], edit: true });
    act(() => result.current.whispers.revise(result.current.whispers.threads[0]!.messages[0]!, null));
    expect(result.current.whispers.threads).toEqual([]);
    expect(result.current.room.messages).toEqual([]);
  });

  it("applies the author's inbound whisper edit and delete without a cue or a new unread", async () => {
    const { result } = mount();
    await whisper();
    vi.clearAllMocks();
    await whisper({ text: 'psst 2', rev: 1, edit: true });
    expect(result.current.whispers.threads[0]!.messages[0]).toMatchObject({ text: 'psst 2', rev: 1 });
    expect(result.current.whispers.unread).toBe(1);
    expect(playCue).not.toHaveBeenCalled();
    await whisper({ text: '', rev: 2, deleted: true, edit: true });
    expect(result.current.whispers.threads).toEqual([]);
    expect(result.current.room.messages).toEqual([]);
  });

  it('sends one wrapped key per reachable member session, and a box only they can open', async () => {
    const { result } = mount();
    act(() => result.current.whispers.send([BOB_U, GUS_U], ' plan B '));
    expect(result.current.whispers.threads[0]!.messages[0]).toMatchObject({ self: true, undelivered: [GUS_U], shownIn: 'room-1', text: 'plan B' });
    expect(result.current.room.messages).toHaveLength(1);
    await flush();
    const sent = signaling.send.mock.calls.map(([m]) => m).filter((m) => m.type === 'whisper');
    expect(sent).toEqual([{ type: 'whisper', to: [BOB_U, GUS_U], mid: expect.any(String), box: expect.any(String), keys: { 'peer-bob': expect.any(String) } }]);
    const { mid, box, keys, to } = sent[0] as { mid: string; box: string; keys: Record<string, string>; to: string[] };
    const me = await others.verifiedWhisperKey(KEY, SPACE, ME, mine);
    expect(await others.openWrapped(SPACE, mid, whisperAad(SPACE, mid, ME, to), box, keys, 'peer-bob', { key: me!, published: mine })).toEqual({ text: 'plan B', at: expect.any(Number) });
  });

  it('sends nothing when nobody in the thread can be reached', async () => {
    const { result } = mount();
    act(() => result.current.whispers.send([GUS_U], 'hello?'));
    await flush();
    expect(signaling.send.mock.calls.some(([m]) => m.type === 'whisper')).toBe(false);
    expect(result.current.whispers.threads).toEqual([]);
  });

  it('sends nothing, and keeps no line, when the only member named has a key that does not verify', async () => {
    presence.writePresence((s) => ({
      ...s,
      spacePresence: s.spacePresence.map((p) => (p.peer.userId === BOB_U ? { ...p, peer: { ...p.peer, whisperKey: published[ADA_U]! } } : p)),
    }));
    const { result } = mount();
    act(() => result.current.whispers.send([BOB_U], 'hi'));
    await flush();
    expect(signaling.send.mock.calls.some(([m]) => m.type === 'whisper')).toBe(false);
    expect(result.current.whispers.threads).toEqual([]);
  });

  it('opens a thread on the Whispers tab with its message to reveal, and drops the reveal for any other thread', () => {
    const { result } = mount();
    act(() => result.current.openThread(ADA_KEY, 'w1'));
    expect(result.current.channel).toBe('whispers');
    expect(result.current.whispers.openThread).toBe(ADA_KEY);
    expect(result.current.revealId).toBe('w1');

    const bob = JSON.stringify([BOB_U]);
    act(() => result.current.openThread(bob));
    expect(result.current.whispers.openThread).toBe(bob);
    expect(result.current.revealId).toBeNull();
  });

  it('forgets a reveal once its log is left, so a return does not replay it', () => {
    const { result } = mount();
    act(() => result.current.openThread(ADA_KEY, 'w1'));
    act(() => result.current.setChannel('room'));
    expect(result.current.revealId).toBeNull();
    act(() => result.current.setChannel('whispers'));
    expect(result.current.revealId).toBeNull();
  });

  it("opens a whisper toast's thread on a click", async () => {
    const { result } = mount();
    await whisper();
    pressToast(chatToastId(SPACE, whisperLogKey(ADA_KEY)), 'click');
    expect(readSetting('chatVisible')).toBe(true);
    expect(result.current.channel).toBe('whispers');
    expect(result.current.whispers.openThread).toBe(ADA_KEY);
  });

  it("sends a whisper toast's reply to its thread and marks the thread read, leaving chat as it was", async () => {
    const { result } = mount();
    await whisper();
    pressToast(chatToastId(SPACE, whisperLogKey(ADA_KEY)), { reply: 'on my way' });
    await flush();
    expect(result.current.whispers.threads[0]!.messages.map((m) => m.text)).toEqual(['psst', 'on my way']);
    expect(signaling.send.mock.calls.filter(([m]) => m.type === 'whisper').map(([m]) => (m as { to: string[] }).to)).toEqual([[ADA_U]]);
    expect(result.current.whispers.unread).toBe(0);
    expect(readSetting('chatVisible')).toBe(false);
    expect(result.current.channel).not.toBe('whispers');
  });

  it("sends no reply from a toast of a Space that is no longer open, and says so", async () => {
    const { result } = mount();
    pressToast(chatToastId('space-2', whisperLogKey(ADA_KEY)), { reply: 'on my way' });
    pressToast(chatToastId('space-2', whisperLogKey(ADA_KEY)), 'click');
    await flush();
    expect(signaling.send.mock.calls.some(([m]) => m.type === 'whisper')).toBe(false);
    expect(result.current.channel).not.toBe('whispers');
    expect(readToasts().map((t) => t.text)).toEqual(["Reply not sent: that Space isn't open."]);
  });

  it('sends on the channel it is given, whatever tab is shown', async () => {
    const { result } = mount();
    act(() => result.current.setChannel('whispers'));
    act(() => result.current.sendChat('space', 'to all'));
    act(() => result.current.sendChat('room', 'to room'));
    await flush();
    expect(result.current.space.messages.map((m) => m.text)).toEqual(['to all']);
    expect(result.current.room.messages.map((m) => m.text)).toEqual(['to room']);
    expect(signaling.send).toHaveBeenCalledWith(expect.objectContaining({ type: 'chat', scope: 'space' }));
    expect(signaling.send).toHaveBeenCalledWith(expect.not.objectContaining({ scope: 'space' }));
  });

  it('shows no preview where the room has chat off', async () => {
    writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS.map((r) => ({ ...r, featuresOff: ['chat' as const] })), spaceKey: KEY }]);
    const { result } = mount();
    await whisper();
    expect(result.current.room.messages).toEqual([]);
    expect(result.current.whispers.threads[0]!.messages[0]!.shownIn).toBeUndefined();
  });

  it('deletes the whisper when its preview is deleted', async () => {
    const { result } = mount();
    await whisper();
    act(() => result.current.deleteLocal('w1'));
    expect(result.current.whispers.threads).toEqual([]);
    expect(result.current.room.messages).toEqual([]);
  });

  it('keeps live threads and their previews when history is switched on', async () => {
    writeSetting('chatHistoryPersist', false);
    const { result } = mount();
    await whisper();
    act(() => writeSetting('chatHistoryPersist', true));
    await act(async () => {});
    expect(result.current.whispers.threads.map((t) => t.key)).toEqual([ADA_KEY]);
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['w1']);
  });

  it("restores a Space's saved threads, previews included", async () => {
    history.loadWhispers.mockResolvedValue({
      [ADA_KEY]: { messages: [{ id: 'old', userId: ADA.userId, senderName: 'Ada', text: 'earlier', at: 1, self: false, thread: ADA_KEY, shownIn: 'room-1' }] },
    });
    const { result } = mount();
    await act(async () => {});
    expect(history.loadWhispers).toHaveBeenCalledWith('space-1');
    expect(result.current.whispers.threads[0]!.messages.map((m) => m.id)).toEqual(['old']);
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['old']);
  });
});

describe('chat: encryption', () => {
  const DIFFERENT = "Some messages couldn't be decrypted: they were sent with a different invite code.";
  const toasts = (): string[] => readToasts().map((t) => t.text);

  it("drops a line moved to another channel or given another sender, whatever its text says", async () => {
    const { result } = mount();
    await arrive({ mid: 'm1', channel: 'room-2' });
    const forged = await sealed({ mid: 'm2', userId: 'user-eve' });
    act(() => deliver({ ...forged, userId: ADA.userId } as ServerMessage));
    await flush();
    await arrive({ mid: 'm3', scope: 'space', channel: 'room-1' });
    expect(result.current.room.messages).toEqual([]);
    expect(result.current.space.messages).toEqual([]);
    expect(toasts()).toEqual([DIFFERENT]);
  });

  it('drops a line sealed under another key', async () => {
    const { result } = mount();
    await arrive({ key: newSpaceKey() });
    expect(result.current.room.messages).toEqual([]);
    expect(toasts()).toEqual([DIFFERENT]);
  });

  it('toasts once per connection however many lines fail, and again after a fresh join', async () => {
    mount();
    await arrive({ mid: 'm1', key: newSpaceKey() });
    resetToasts();
    await arrive({ mid: 'm2', key: newSpaceKey() });
    expect(toasts()).toEqual([]);
    await emit({ type: 'welcome', ownerId: null, recentSpaceChat: [], recentRoomChat: [] });
    await arrive({ mid: 'm3', key: newSpaceKey() });
    expect(toasts()).toEqual([DIFFERENT]);
  });

  it('counts a replayed line that fails toward the toast and merges the rest', async () => {
    const { result } = mount();
    await emit({ type: 'welcome', recentRoomChat: [await roomReplay('bad', { key: newSpaceKey() }), await roomReplay('good')] });
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['good']);
    expect(toasts()).toEqual([DIFFERENT]);
  });

  it('delivers in wire order even when the first line takes longer to open', async () => {
    const { result } = mount();
    const first = await sealed({ mid: 'm1', text: 'x'.repeat(500) });
    const second = await sealed({ mid: 'm2' });
    act(() => {
      deliver(first);
      deliver(second);
    });
    await flush();
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('drops a line whose room was left while it opened', async () => {
    const { result, rerender } = mount();
    const line = await sealed({ mid: 'm1' });
    act(() => deliver(line));
    act(() => void room.joinRoom('room-2'));
    rerender({ roomId: 'room-2' });
    await flush();
    expect(result.current.room.messages).toEqual([]);
  });

  it('raises no toast for a line from the old Space that fails to open after a Space switch', async () => {
    const { rerender } = mount();
    const line = await sealed({ key: newSpaceKey() });
    act(() => deliver(line));
    rerender({ spaceId: 'space-2' });
    act(() => writeSetting('activeSpaceId', 'space-2'));
    await flush();
    expect(toasts()).toEqual([]);
  });

  describe('in a Space without a key', () => {
    beforeEach(() => writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: ROOMS }]));

    it('shows a line as undecryptable with a way forward, and logs nothing', async () => {
      const { result } = mount();
      await arrive();
      expect(result.current.room.messages).toEqual([]);
      expect(toasts()).toEqual(["This Space's chat is encrypted. Ask the Space owner for a new invite code."]);
    });

    it('sends nothing and echoes nothing', async () => {
      const { result } = mount();
      act(() => result.current.sendChat('room', 'hello'));
      await flush();
      expect(result.current.room.messages).toEqual([]);
      expect(signaling.send).not.toHaveBeenCalled();
    });

    it('neither floats a reaction nor sends one', async () => {
      const { result } = mount();
      await react();
      act(() => result.current.react('🎉'));
      await flush();
      expect(spawnFloat).not.toHaveBeenCalled();
      expect(signaling.send).not.toHaveBeenCalled();
    });
  });
});

describe('chat: dice rolls', () => {
  let dice: Awaited<ReturnType<typeof rolledDice>>;
  let ROLL_TEXT: string;
  beforeAll(async () => {
    dice = await rolledDice();
    ROLL_TEXT = formatRoll(dice.spec, dice.values);
  });

  it('lands a roll behind a line that is still opening, in its plain-text form', async () => {
    const { result } = mount();
    const line = await sealed({ mid: 'line1' });
    const roll = await sealedRoll();
    act(() => {
      deliver(line);
      deliver(roll);
    });
    await flush();
    expect(result.current.room.messages.map((m) => [m.id, m.text])).toEqual([['line1', 'hi'], ['roll1', ROLL_TEXT]]);
    expect(result.current.room.messages[1]).toMatchObject({ roll: dice, senderName: 'Ada', self: false });
    expect(result.current.room.messages[1]!.roll).not.toHaveProperty('verified');
  });

  it('routes a Space roll to the Space log and drops a roll for another room', async () => {
    const { result } = mount();
    await emit(await sealedRoll({ mid: 's1', scope: 'space', room: undefined }));
    await emit(await sealedRoll({ mid: 'other', room: 'room-9' }));
    expect(result.current.space.messages.map((m) => m.id)).toEqual(['s1']);
    expect(result.current.room.messages).toEqual([]);
  });

  it('drops a roll it cannot open with a toast, as a line does, and drops it silently while chat is off', async () => {
    const roll = await sealedRoll();
    writeSettings({ spaces: [{ id: SPACE, name: 'Space', rooms: ROOMS }] });
    const { result } = mount();
    await emit(roll as Record<string, unknown>);
    expect(result.current.room.messages).toEqual([]);
    expect(readToasts()).toHaveLength(1);
    resetToasts();
    writeSettings({ spaces: [{ id: SPACE, name: 'Space', rooms: ROOMS, spaceKey: KEY }] });
    const off = mount({ enabled: false });
    await emit(roll as Record<string, unknown>);
    expect(off.result.current.room.messages).toEqual([]);
    expect(readToasts()).toEqual([]);
  });

  it('lands our own roll silent, as ours', async () => {
    const { result } = mount();
    await emit((await sealedRoll({ userId: ME, from: 'peer-me' })) as Record<string, unknown>);
    expect(result.current.room.messages[0]).toMatchObject({ self: true, senderName: 'Me', roll: dice });
    expect(playCue).not.toHaveBeenCalled();
    expect(result.current.room.unread).toBe(0);
  });

  it('merges a replayed roll with lines in time order', async () => {
    const { result } = mount();
    await emit({
      type: 'welcome',
      recentSpaceChat: [],
      recentRoomChat: [await rollReplay('roll1'), await roomReplay('r1', { ago: 10_000 }), await roomReplay('r2', { ago: 1_000 })],
    });
    expect(result.current.room.messages.map((m) => m.id)).toEqual(['r1', 'roll1', 'r2']);
    expect(result.current.room.messages[1]).toMatchObject({ text: ROLL_TEXT, roll: dice });
  });

  it('drops a replayed roll without a Space key, with the one toast a line gets', async () => {
    const replayed = await rollReplay('roll1');
    writeSettings({ spaces: [{ id: SPACE, name: 'Space', rooms: ROOMS }] });
    const { result } = mount();
    await emit({ type: 'welcome', recentSpaceChat: [], recentRoomChat: [replayed] });
    expect(result.current.room.messages).toEqual([]);
    expect(readToasts()).toHaveLength(1);
  });

  it('sends a sealed roll for the channel, its seed and reply inside the box, and refuses the fourth inside the burst', async () => {
    const { result } = mount();
    const spec = dice.spec;
    expect(result.current.roll(spec, { channel: 'room' })).toBe(true);
    expect(result.current.roll(spec, { channel: 'space' }, 'm0')).toBe(true);
    expect(result.current.roll(spec, { channel: 'room' })).toBe(true);
    expect(result.current.roll(spec, { channel: 'room' })).toBe(false);
    await flush();
    const sent = signaling.send.mock.calls.map(([m]) => m) as { type: 'roll'; mid: string; box: string; scope?: 'space' }[];
    expect(sent.map((m) => [m.type, m.scope])).toEqual([['roll', undefined], ['roll', 'space'], ['roll', undefined]]);
    expect(sent[0]).not.toHaveProperty('spec');
    const key = await spaceLineKey(KEY, SPACE);
    expect(await openRollBox(key, lineAad(SPACE, 'room-1', sent[0]!.mid, ME, 'roll'), sent[0]!.box)).toMatchObject({ spec });
    expect(await openRollBox(key, lineAad(SPACE, SPACE_CHAT_KEY, sent[1]!.mid, ME, 'roll'), sent[1]!.box)).toMatchObject({ spec, replyTo: 'm0' });
    expect(result.current.room.messages).toEqual([]);
  });
});

describe('chat: live chat', () => {
  afterEach(() => liveChat.publishLiveChat(null));

  it('publishes the engine chat, and a reader of the slice sees a new message', async () => {
    room.resetCurrentRoom();
    room.joinRoom('room-1');
    const Reader = (): React.JSX.Element => createElement('span', { 'data-testid': 'count' }, liveChat.useLiveChat((c) => c?.room.messages.length ?? 0));
    const args = { signaling, iceServers: [], displayName: 'Me', userId: ME, spaceId: SPACE, roomId: 'room-1', enabled: true, spaceChatOff: false, windowFocused: true };
    const { getByTestId } = render(createElement('div', null, createElement(ChatEngine, args), createElement(Reader)));
    expect(liveChat.readLiveChat()).not.toBeNull();
    expect(getByTestId('count').textContent).toBe('0');
    await arrive();
    expect(getByTestId('count').textContent).toBe('1');
  });
});
