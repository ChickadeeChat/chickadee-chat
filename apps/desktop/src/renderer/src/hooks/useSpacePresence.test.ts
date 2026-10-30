// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PresenceStatus } from '@chickadee/shared';
import type { SeenPeer, SeenSpacePresence } from '../lib/peerBoxes';

const ME = 'user-me';
let spaceUsers: typeof import('./useSpacePresence').spaceUsers;

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  ({ spaceUsers } = await import('./useSpacePresence'));
});

/** A member whose status box opened to `status`; null while it has not. */
const entry = (userId: string, name: string, status: PresenceStatus | null, roomId: string | null = 'r1'): SeenSpacePresence =>
  ({ peer: { id: `s-${userId}`, userId, displayName: name, status } as SeenPeer, roomId }) as SeenSpacePresence;

describe('spaceUsers', () => {
  const rooms = [{ id: 'r1', label: 'Den', icon: 'x' }] as Parameters<typeof spaceUsers>[1];

  it('shows an invisible member outside our room as Offline, last, in no place but still in their room', () => {
    const users = spaceUsers([entry('u1', 'Ada', 'invisible'), entry('u2', 'Bob', 'online')], rooms, null);
    expect(users.map((u) => [u.name, u.status, u.where, u.roomId])).toEqual([
      ['Bob', 'online', 'in Den', 'r1'],
      ['Ada', 'offline', '', 'r1'],
    ]);
    expect(spaceUsers([entry('u1', 'Ada', 'invisible')], rooms, 'r2')[0]!.status).toBe('offline');
  });

  it('shows an invisible member to their own room as they are', () => {
    expect(spaceUsers([entry('u1', 'Ada', 'invisible')], rooms, 'r1').map((u) => [u.status, u.where])).toEqual([['invisible', 'in Den']]);
  });

  it('lists a member whose status has not opened as Offline outside our room, and online in it', () => {
    expect(spaceUsers([entry('u1', 'Ada', null)], rooms, null).map((u) => [u.name, u.status])).toEqual([['Ada', 'offline']]);
    expect(spaceUsers([entry('u1', 'Ada', null)], rooms, 'r1')[0]!.status).toBe('online');
  });

  it('keeps our own Invisible status', () => {
    expect(spaceUsers([entry(ME, 'Me', 'invisible')], rooms, null)[0]!.status).toBe('invisible');
  });
});
