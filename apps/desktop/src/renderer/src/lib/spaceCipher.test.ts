// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { lineAad, newSpaceKey, openInOrder, openLine, sealLine, spaceLineKey } from './chatCrypto';
import { readToasts, resetToasts } from './toasts';
import { SPACE_CHAT_KEY } from '../hooks/useChatLog';

const ME = 'user-me';
const SPACE = 'space-1';
const KEY = newSpaceKey();
const NO_KEY = "This Space's chat is encrypted. Ask the Space owner for a new invite code.";
const WRONG_KEY = "Some messages couldn't be decrypted: they were sent with a different invite code.";

let cipher: typeof import('./spaceCipher');
let settings: typeof import('./settings');
let room: typeof import('./currentRoom');

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  settings = await import('./settings');
  room = await import('./currentRoom');
  cipher = await import('./spaceCipher');
});

const toasts = (): string[] => readToasts().map((t) => t.text);
const flush = (): Promise<void> => new Promise<void>((resolve) => openInOrder(Promise.resolve(), () => resolve()));

const seal = async (mid: string, channel: string, over: { key?: string; userId?: string } = {}) => {
  const userId = over.userId ?? 'user-ada';
  const box = await sealLine(await spaceLineKey(over.key ?? KEY, SPACE), lineAad(SPACE, channel, mid, userId), { text: mid });
  return { mid, userId, box };
};

beforeEach(() => {
  settings.writeSettings({ activeSpaceId: SPACE, spaces: [{ id: SPACE, name: 'Space', rooms: [], spaceKey: KEY }] });
  room.resetCurrentRoom();
  room.joinRoom('room-1');
  resetToasts();
  cipher.resetUndecryptable();
});
afterEach(() => vi.restoreAllMocks());

describe('receiveLine', () => {
  it('opens a Space line and a room line under the Space key', async () => {
    const got: string[] = [];
    cipher.receiveLine(await seal('s1', SPACE_CHAT_KEY), 'space', (b) => got.push(b.text));
    cipher.receiveLine(await seal('r1', 'room-1'), 'room', (b) => got.push(b.text));
    await flush();
    expect(got).toEqual(['s1', 'r1']);
    expect(toasts()).toEqual([]);
  });

  it('toasts a line that fails under a held key as sent with a different invite code', async () => {
    const deliver = vi.fn();
    cipher.receiveLine(await seal('r1', 'room-1', { key: newSpaceKey() }), 'room', deliver);
    cipher.receiveLine(await seal('r2', 'room-2'), 'room', deliver);
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([WRONG_KEY]);
  });

  it('toasts a line in a Space without a key as needing a new invite code', async () => {
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: [] }]);
    const deliver = vi.fn();
    cipher.receiveLine(await seal('r1', 'room-1'), 'room', deliver);
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([NO_KEY]);
  });

  it('warns without a toast when there is no room for a room line to land in', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const line = await seal('r1', 'room-1');
    room.leaveRoom();
    cipher.receiveLine(line, 'room', vi.fn());
    await flush();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual([]);
  });

  it('toasts once per Space connection, and again after resetUndecryptable', async () => {
    const bad = (mid: string) => seal(mid, 'room-1', { key: newSpaceKey() });
    cipher.receiveLine(await bad('r1'), 'room', vi.fn());
    await flush();
    resetToasts();
    cipher.receiveLine(await bad('r2'), 'room', vi.fn());
    await flush();
    expect(toasts()).toEqual([]);
    cipher.resetUndecryptable();
    cipher.receiveLine(await bad('r3'), 'room', vi.fn());
    await flush();
    expect(toasts()).toEqual([WRONG_KEY]);
  });

  it('drops a line silently when the Space moved on while it opened, even one that fails', async () => {
    const deliver = vi.fn();
    const [good, bad] = [await seal('s1', SPACE_CHAT_KEY), await seal('s2', SPACE_CHAT_KEY, { key: newSpaceKey() })];
    cipher.receiveLine(good, 'space', deliver);
    cipher.receiveLine(bad, 'space', deliver);
    settings.writeSetting('activeSpaceId', 'space-2');
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  it('drops a room line when the room moved on, but a Space line survives the room change', async () => {
    const got: string[] = [];
    const [r1, r2, s1] = [await seal('r1', 'room-1'), await seal('r2', 'room-1', { key: newSpaceKey() }), await seal('s1', SPACE_CHAT_KEY)];
    cipher.receiveLine(r1, 'room', (b) => got.push(b.text));
    cipher.receiveLine(r2, 'room', (b) => got.push(b.text));
    cipher.receiveLine(s1, 'space', (b) => got.push(b.text));
    room.joinRoom('room-2');
    await flush();
    expect(got).toEqual(['s1']);
    expect(toasts()).toEqual([]);
  });
});

describe('receiveReplay', () => {
  it('delivers every line with a null for each failure, and reports the batch once', async () => {
    const lines = [await seal('a', SPACE_CHAT_KEY), await seal('b', SPACE_CHAT_KEY, { key: newSpaceKey() }), await seal('c', SPACE_CHAT_KEY, { key: newSpaceKey() })];
    const deliver = vi.fn();
    cipher.receiveReplay(lines, 'space', deliver);
    await flush();
    expect(deliver).toHaveBeenCalledWith([{ text: 'a' }, null, null]);
    expect(toasts()).toEqual([WRONG_KEY]);
  });

  it('drops a replay whose room moved on, without a toast', async () => {
    const deliver = vi.fn();
    cipher.receiveReplay([await seal('a', 'room-1', { key: newSpaceKey() })], 'room', deliver);
    room.joinRoom('room-2');
    await flush();
    expect(deliver).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });
});

describe('sendLine', () => {
  it('seals a body that opens under this Space, channel, mid and sender, and returns true', async () => {
    const send = vi.fn();
    expect(cipher.sendLine('room', 'm1', { text: 'hello' }, send)).toBe(true);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(await openLine(await spaceLineKey(KEY, SPACE), lineAad(SPACE, 'room-1', 'm1', ME), send.mock.calls[0]![0] as string)).toEqual({ text: 'hello' });
  });

  it('refuses, queueing nothing, without a key, a Space or a room for a room line', async () => {
    const send = vi.fn();
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: [] }]);
    expect(cipher.sendLine('space', 'm1', { text: 'x' }, send)).toBe(false);
    settings.writeSetting('spaces', [{ id: SPACE, name: 'Space', rooms: [], spaceKey: KEY }]);
    room.leaveRoom();
    expect(cipher.sendLine('room', 'm2', { text: 'x' }, send)).toBe(false);
    expect(cipher.sendLine('space', 'm3', { text: 'x' }, send)).toBe(true);
    settings.writeSetting('activeSpaceId', null);
    expect(cipher.sendLine('space', 'm4', { text: 'x' }, send)).toBe(false);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
