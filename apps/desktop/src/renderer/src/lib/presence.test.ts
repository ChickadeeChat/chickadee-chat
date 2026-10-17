import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpacePresence } from '@chickadee/shared';
import { appearsOnline, othersInRoom, readPresence, resetPresence, subscribePresence, writePresence } from './presence';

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

const entry = (userId: string, roomId: string | null, over: { status?: 'invisible'; leftAt?: number } = {}): SpacePresence =>
  ({ peer: { id: `peer-${userId}`, userId, status: over.status }, roomId, leftAt: over.leftAt }) as SpacePresence;

describe('appearsOnline', () => {
  it('shows a live visible member and not one who left', () => {
    expect(appearsOnline(entry('a', 'r1'), null)).toBe(true);
    expect(appearsOnline(entry('a', 'r1', { leftAt: 1 }), 'r1')).toBe(false);
  });

  it('shows an Invisible member to their own room only', () => {
    expect(appearsOnline(entry('a', 'r1', { status: 'invisible' }), null)).toBe(false);
    expect(appearsOnline(entry('a', 'r1', { status: 'invisible' }), 'r1')).toBe(true);
    expect(appearsOnline(entry('a', 'r1', { status: 'invisible' }), 'r2')).toBe(false);
    expect(appearsOnline(entry('a', null, { status: 'invisible' }), null)).toBe(false);
  });
});

describe('othersInRoom', () => {
  it('counts the other members of that room, Invisible ones included, and not us', () => {
    const list = [entry('me', 'r1'), entry('a', 'r1'), entry('b', 'r1', { status: 'invisible' }), entry('c', 'r2'), entry('d', null)];
    expect(othersInRoom(list, 'me', 'r1')).toBe(2);
    expect(othersInRoom(list, 'me', 'r2')).toBe(1);
    expect(othersInRoom(list, undefined, 'r1')).toBe(3);
  });
});
