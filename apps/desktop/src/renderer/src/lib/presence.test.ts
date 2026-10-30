import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PresenceStatus, SpacePresence } from '@chickadee/shared';
import type { SignalingState } from '../hooks/useSignaling';
import { appearsOnline, othersInRoom, readPresence, resetPresence, statusKey, subscribePresence, writePresence } from './presence';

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

const BOX = 'QUJD'.repeat(12);
const entry = (userId: string, roomId: string | null, over: { leftAt?: number } = {}): SpacePresence =>
  ({ peer: { id: `peer-${userId}`, userId, statusBox: BOX }, roomId, leftAt: over.leftAt }) as SpacePresence;
/** What member `a`'s box opened to. */
const opened = (status: PresenceStatus): SignalingState['statuses'] => new Map([[statusKey({ userId: 'a', statusBox: BOX }), { status, customStatus: null }]]);
const ONLINE = opened('online');
const INVISIBLE = opened('invisible');

describe('appearsOnline', () => {
  it('shows a live visible member and not one who left', () => {
    expect(appearsOnline(entry('a', 'r1'), null, ONLINE)).toBe(true);
    expect(appearsOnline(entry('a', 'r1', { leftAt: 1 }), 'r1', ONLINE)).toBe(false);
  });

  it('shows an Invisible member to their own room only', () => {
    expect(appearsOnline(entry('a', 'r1'), null, INVISIBLE)).toBe(false);
    expect(appearsOnline(entry('a', 'r1'), 'r1', INVISIBLE)).toBe(true);
    expect(appearsOnline(entry('a', 'r1'), 'r2', INVISIBLE)).toBe(false);
    expect(appearsOnline(entry('a', null), null, INVISIBLE)).toBe(false);
  });

  it("treats a status it cannot read as Invisible, and another member's box as unread", () => {
    expect(appearsOnline(entry('a', 'r1'), null, new Map())).toBe(false);
    expect(appearsOnline(entry('a', 'r1'), 'r1', new Map())).toBe(true);
    expect(appearsOnline(entry('b', 'r1'), null, ONLINE)).toBe(false);
  });
});

describe('othersInRoom', () => {
  it('counts the other members of that room, Invisible ones included, and not us', () => {
    const list = [entry('me', 'r1'), entry('a', 'r1'), entry('b', 'r1'), entry('c', 'r2'), entry('d', null)];
    expect(othersInRoom(list, 'me', 'r1')).toBe(2);
    expect(othersInRoom(list, 'me', 'r2')).toBe(1);
    expect(othersInRoom(list, undefined, 'r1')).toBe(3);
  });
});
