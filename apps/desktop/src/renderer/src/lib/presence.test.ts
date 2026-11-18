import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeenSpacePresence } from './peerBoxes';
import { INITIAL } from '../hooks/presenceReducer';
import type { SignalingState } from '../hooks/useSignaling';
import { cantConnect, onBackupHost, othersInRoom, readCantConnect, readPresence, resetPresence, subscribePresence, writePresence } from './presence';

beforeEach(() => resetPresence());

describe('presence store', () => {
  it('notifies on a change only, and not after unsubscribing', () => {
    const listener = vi.fn();
    const unsubscribe = subscribePresence(listener);

    writePresence((prev) => prev);
    expect(listener).not.toHaveBeenCalled();

    const before = readPresence();
    writePresence((prev) => ({ ...prev, status: 'connecting' }));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readPresence()).not.toBe(before);
    expect(readPresence()).toBe(readPresence());

    unsubscribe();
    writePresence((prev) => ({ ...prev, status: 'connected' }));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('cantConnect', () => {
  const at = (status: SignalingState['status'], over: Partial<SignalingState> = {}): SignalingState => ({ ...INITIAL, status, ...over });

  it('is a final refusal while kicked, offering an update only when the server asked for one', () => {
    expect(cantConnect(at('kicked', { error: 'banned' }))).toEqual({ words: 'banned', remedy: null, final: true });
    expect(cantConnect(at('kicked', { error: 'old', updateRequired: true }))).toEqual({ words: 'old', remedy: 'update', final: true });
  });

  it('offers a reconnect, not final, while in error', () => {
    expect(cantConnect(at('error', { error: 'lost' }))).toEqual({ words: 'lost', remedy: 'reconnect', final: false });
  });

  it('is null while it works or is only opening', () => {
    for (const status of ['connected', 'connecting', 'reconnecting', 'idle', 'closed'] as const) expect(cantConnect(at(status, { error: 'stale' })), status).toBeNull();
    expect(readCantConnect()).toBeNull();
  });

  // The status decides, as every reader decided before it; every writer sets the words.
  it('follows the status even without words', () => {
    expect(cantConnect(at('kicked'))).toEqual({ words: '', remedy: null, final: true });
  });
});

describe('onBackupHost', () => {
  const PC = `wss://192.168.2.5:1/?fp=${'A'.repeat(43)}`;

  it('is true only below the primary on an address naming a certificate', () => {
    expect(onBackupHost({ usingFallback: true, endpoint: PC })).toBe(true);
    expect(onBackupHost({ usingFallback: false, endpoint: PC })).toBe(false);
    expect(onBackupHost({ usingFallback: true, endpoint: 'wss://cloud.example' })).toBe(false);
  });
});

const entry = (userId: string, roomId: string | null): SeenSpacePresence =>
  ({ peer: { id: `peer-${userId}`, userId, status: 'online' }, roomId }) as SeenSpacePresence;

describe('othersInRoom', () => {
  it('counts the other members of that room, and not us', () => {
    const list = [entry('me', 'r1'), entry('a', 'r1'), entry('b', 'r1'), entry('c', 'r2'), entry('d', null)];
    expect(othersInRoom(list, 'me', 'r1')).toBe(2);
    expect(othersInRoom(list, 'me', 'r2')).toBe(1);
    expect(othersInRoom(list, undefined, 'r1')).toBe(3);
  });
});
