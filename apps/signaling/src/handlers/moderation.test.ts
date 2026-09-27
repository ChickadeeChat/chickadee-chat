import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { Peer, PeerId, ServerMessage } from '@chickadee/shared';
import {
  resetState,
  roomLocks,
  rooms,
  spaceBans,
  spaceConnections,
  spaceFallbacks,
  spaceLocks,
  spaceOwners,
  spacePresence,
  type Connection,
} from '../state';
import {
  handleBanUser,
  handleKickUser,
  handleSetRoomLock,
  handleSetSpaceFallbacks,
  handleSetSpaceLock,
  handleTransferOwnership,
  handleUnbanUser,
} from './moderation';
import { deliver } from './deliver';

const SPACE = 'space-1';
const ROOM = 'space-1:general';

class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];
  closedWith: number | null = null;
  send(payload: string): void { this.sent.push(JSON.parse(payload) as ServerMessage); }
  close(code?: number): void { this.closedWith = code ?? 1000; }
  removeAllListeners(): void {}
  has(type: ServerMessage['type']): boolean { return this.sent.some((m) => m.type === type); }
  first<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> | undefined {
    return this.sent.find((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  }
}

/** Register a connection in the room + space maps, as handleJoin would. */
function join(id: string, userId: string, room: string | null = ROOM): Connection & { fake: FakeSocket } {
  const fake = new FakeSocket();
  const conn = {
    socket: fake as unknown as WebSocket,
    peer: { id, userId, displayName: userId } as Peer,
    space: SPACE,
    room,
    fake,
  };
  if (room) {
    const members = rooms.get(room) ?? new Map<PeerId, Connection>();
    members.set(id, conn);
    rooms.set(room, members);
  }
  const conns = spaceConnections.get(SPACE) ?? new Map<PeerId, Connection>();
  conns.set(id, conn);
  spaceConnections.set(SPACE, conns);

  const presence = spacePresence.get(SPACE) ?? new Map();
  presence.set(userId, { peer: conn.peer, roomId: room });
  spacePresence.set(SPACE, presence);
  return conn;
}

afterEach(() => resetState());

describe('authority is enforced at the call sites, not just in canModerate', () => {
  it('a plain member cannot kick, ban, lock or transfer', () => {
    // The room's FIRST member is its moderator by derivation, so a genuinely
    // plain member has to join behind someone else.
    join('mod', 'user-mod');
    const member = join('a', 'user-a');
    const victim = join('b', 'user-b');

    handleKickUser(member, 'user-b', 'space');
    handleBanUser(member, 'user-b');
    handleSetRoomLock(member, 'general', true);
    handleSetSpaceLock(member, true);
    handleTransferOwnership(member, 'user-b');

    expect(victim.fake.closedWith).toBeNull();
    expect(spaceBans.get(SPACE)?.size ?? 0).toBe(0);
    expect(roomLocks.size).toBe(0);
    expect(spaceLocks.get(SPACE)).toBeUndefined();
    expect(spaceOwners.get(SPACE)).toBeUndefined();
  });

  /** Silent no-op on deny is deliberate — a deterrent, not a security boundary. */
  it('a denied command answers nothing at all', () => {
    const member = join('a', 'user-a');
    join('b', 'user-b');
    handleBanUser(member, 'user-b');
    expect(member.fake.sent).toEqual([]);
  });

  it('nobody can act on themselves, owner included', () => {
    spaceOwners.set(SPACE, 'user-a');
    const owner = join('a', 'user-a');
    handleKickUser(owner, 'user-a', 'space');
    handleBanUser(owner, 'user-a');
    expect(owner.fake.closedWith).toBeNull();
    expect(spaceBans.get(SPACE)?.size ?? 0).toBe(0);
  });

  it('a room moderator cannot touch the owner', () => {
    spaceOwners.set(SPACE, 'user-owner');
    const mod = join('a', 'user-a'); // first in the room = moderator
    const owner = join('b', 'user-owner');
    handleKickUser(mod, 'user-owner', 'room');
    expect(owner.fake.has('kicked')).toBe(false);
  });

  it('a room moderator cannot reach outside its own room', () => {
    const mod = join('a', 'user-a');
    const elsewhere = join('b', 'user-b', 'space-1:other');
    handleKickUser(mod, 'user-b', 'room');
    expect(elsewhere.fake.has('kicked')).toBe(false);
  });

  it('a room moderator locks their own room, never another', () => {
    const mod = join('a', 'user-a');
    join('b', 'user-b', 'space-1:other');
    handleSetRoomLock(mod, 'other', true);
    expect(roomLocks.has('space-1:other')).toBe(false);
    handleSetRoomLock(mod, 'general', true);
    expect(roomLocks.has(ROOM)).toBe(true);
  });

  it('space-scoped actions are owner-only, not moderator-grade', () => {
    const mod = join('a', 'user-a'); // moderator of ROOM
    const victim = join('b', 'user-b');
    handleKickUser(mod, 'user-b', 'space');
    expect(victim.fake.closedWith).toBeNull();
    handleSetSpaceFallbacks(mod, ['ws://backup']);
    expect(spaceFallbacks.get(SPACE)).toBeUndefined();
  });
});

describe('owner commands take effect', () => {
  const asOwner = () => {
    spaceOwners.set(SPACE, 'user-owner');
    return join('o', 'user-owner');
  };

  it('kick-space closes the target and kick-room returns them to the lobby', () => {
    const owner = asOwner();
    const victim = join('b', 'user-b');
    handleKickUser(owner, 'user-b', 'room');
    expect(victim.fake.first('kicked')?.scope).toBe('room');
    expect(victim.fake.closedWith).toBeNull(); // space connection survives

    const other = join('c', 'user-c');
    handleKickUser(owner, 'user-c', 'space');
    expect(other.fake.first('kicked')).toEqual({ type: 'kicked', scope: 'space', spaceId: SPACE, reason: 'kicked' });
    expect(other.fake.closedWith).toBe(4000);
  });

  it('ban records the display name, evicts presence, and broadcasts the list', () => {
    const owner = asOwner();
    const victim = join('b', 'user-b');
    handleBanUser(owner, 'user-b');

    expect(spaceBans.get(SPACE)?.get('user-b')).toBe('user-b');
    // Evicted before the close, so the disconnect can't re-announce them.
    expect(spacePresence.get(SPACE)?.has('user-b')).toBe(false);
    expect(victim.fake.closedWith).toBe(4000);
    expect(owner.fake.first('ban-state')?.bannedUsers).toEqual([
      { userId: 'user-b', displayName: 'user-b' },
    ]);
  });

  it('unban only broadcasts when it actually removed someone', () => {
    const owner = asOwner();
    handleUnbanUser(owner, 'user-ghost');
    expect(owner.fake.has('ban-state')).toBe(false);

    spaceBans.set(SPACE, new Map([['user-b', 'Bob']]));
    handleUnbanUser(owner, 'user-b');
    expect(owner.fake.first('ban-state')?.bannedUsers).toEqual([]);
  });

  it('locks the room and the space', () => {
    const owner = asOwner();
    handleSetRoomLock(owner, 'general', true);
    expect(roomLocks.has(ROOM)).toBe(true);
    handleSetRoomLock(owner, 'general', false);
    expect(roomLocks.has(ROOM)).toBe(false);

    handleSetSpaceLock(owner, true);
    expect(spaceLocks.get(SPACE)).toBe(true);
  });

  it('locks any occupied room, never an empty one', () => {
    const owner = asOwner();
    join('b', 'user-b', 'space-1:other');
    handleSetRoomLock(owner, 'other', true);
    expect(roomLocks.has('space-1:other')).toBe(true);
    handleSetRoomLock(owner, 'empty', true);
    expect(roomLocks.has('space-1:empty')).toBe(false);
  });

  it('a room lock remembers who was inside, and a repeated lock does not re-snapshot', () => {
    const owner = asOwner();
    join('b', 'user-b');
    handleSetRoomLock(owner, 'general', true);
    expect([...roomLocks.get(ROOM)!]).toEqual(['user-owner', 'user-b']);

    // user-b's connection drops, so they are out of the room mid-reconnect when
    // the lock is pressed again: they must keep their remembered place.
    rooms.get(ROOM)!.delete('b');
    handleSetRoomLock(owner, 'general', true);
    expect(roomLocks.get(ROOM)!.has('user-b')).toBe(true);
  });

  it('sanitizes the backup list rather than trusting it', () => {
    const owner = asOwner();
    deliver(owner, { type: 'set-space-fallbacks', urls: ['ws://good', 'http://nope', 'not a url', 42] });
    expect(spaceFallbacks.get(SPACE)).toEqual(['ws://good']);
  });

  it('transfers ownership, after which the old owner has no authority', () => {
    const owner = asOwner();
    join('b', 'user-b');
    handleTransferOwnership(owner, 'user-b');
    expect(spaceOwners.get(SPACE)).toBe('user-b');

    const victim = join('c', 'user-c');
    handleKickUser(owner, 'user-c', 'space');
    expect(victim.fake.closedWith).toBeNull();
  });

  it('ignores an empty or absent target id', () => {
    const owner = asOwner();
    const victim = join('b', 'user-b');
    deliver(owner, { type: 'kick-user', userId: '', scope: 'space' });
    deliver(owner, { type: 'kick-user', userId: ['user-b'], scope: 'space' });
    deliver(owner, { type: 'ban-user' });
    deliver(owner, { type: 'ban-user', userId: '   ' });
    expect(victim.fake.closedWith).toBeNull();
    expect(spaceBans.get(SPACE)?.size ?? 0).toBe(0);
  });
});
