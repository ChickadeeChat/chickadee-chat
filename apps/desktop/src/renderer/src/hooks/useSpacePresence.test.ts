// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Peer, PresenceStatus, SpacePresence } from '@chickadee/shared';
import { statusKey } from '../lib/presence';

const ME = 'user-me';
let spaceUsers: typeof import('./useSpacePresence').spaceUsers;

beforeAll(async () => {
  window.chickadee = { settings: { userId: ME }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  ({ spaceUsers } = await import('./useSpacePresence'));
});

const entry = (userId: string, name: string, roomId: string | null = 'r1'): SpacePresence =>
  ({ peer: { id: `s-${userId}`, userId, displayName: name, statusBox: `box-${userId}` } as Peer, roomId }) as SpacePresence;
/** What each member's box opened to. */
const opened = (...rows: [userId: string, status: PresenceStatus][]) =>
  new Map(rows.map(([userId, status]) => [statusKey({ userId, statusBox: `box-${userId}` }), { status, customStatus: null }]));

describe('spaceUsers', () => {
  const rooms = [{ id: 'r1', label: 'Den', icon: 'x' }] as Parameters<typeof spaceUsers>[2];

  it('shows an invisible member outside our room as Offline, last, in no place but still in their room', () => {
    const statuses = opened(['u1', 'invisible'], ['u2', 'online']);
    const users = spaceUsers([entry('u1', 'Ada'), entry('u2', 'Bob')], statuses, rooms, null);
    expect(users.map((u) => [u.name, u.status, u.where, u.roomId])).toEqual([
      ['Bob', 'online', 'in Den', 'r1'],
      ['Ada', 'offline', '', 'r1'],
    ]);
    expect(spaceUsers([entry('u1', 'Ada')], statuses, rooms, 'r2')[0]!.status).toBe('offline');
  });

  it('shows an invisible member to their own room as they are', () => {
    expect(spaceUsers([entry('u1', 'Ada')], opened(['u1', 'invisible']), rooms, 'r1').map((u) => [u.status, u.where])).toEqual([['invisible', 'in Den']]);
  });

  it('lists a member whose status does not open as Offline outside our room, and online in it', () => {
    expect(spaceUsers([entry('u1', 'Ada')], opened(), rooms, null).map((u) => [u.name, u.status])).toEqual([['Ada', 'offline']]);
    expect(spaceUsers([entry('u1', 'Ada')], opened(), rooms, 'r1')[0]!.status).toBe('online');
  });

  it('keeps our own Invisible status', () => {
    expect(spaceUsers([entry(ME, 'Me')], opened([ME, 'invisible']), rooms, null)[0]!.status).toBe('invisible');
  });
});
