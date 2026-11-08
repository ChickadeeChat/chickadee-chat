import { describe, expect, it } from 'vitest';
import type { PresenceStatus } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from '../lib/peerBoxes';
import { spaceUsers } from './useSpacePresence';

/** A member whose status box opened to `status`; null while it has not. */
const entry = (userId: string, name: string, status: PresenceStatus | null, roomId: string | null = 'r1', leftAt?: number): SeenSpacePresence =>
  ({ peer: { id: `s-${userId}`, userId, displayName: name, status } as SeenPeer, roomId, leftAt }) as SeenSpacePresence;

describe('spaceUsers', () => {
  const rooms = [{ id: 'r1', label: 'Den', icon: 'x' }] as Parameters<typeof spaceUsers>[1];

  it('shows a live member online and placed', () => {
    expect(spaceUsers([entry('u1', 'Ada', 'away')], rooms).map((u) => [u.status, u.where, u.roomId])).toEqual([['away', 'in Den', 'r1']]);
  });

  it('sorts a member who left last, offline and in no place', () => {
    const users = spaceUsers([entry('u1', 'Ada', 'online', null, 1), entry('u2', 'Bob', 'online')], rooms);
    expect(users.map((u) => [u.name, u.status, u.where])).toEqual([
      ['Bob', 'online', 'in Den'],
      ['Ada', 'offline', ''],
    ]);
  });

  it('reads a member whose status has not opened as online', () => {
    expect(spaceUsers([entry('u1', 'Ada', null)], rooms)[0]!.status).toBe('online');
  });
});
