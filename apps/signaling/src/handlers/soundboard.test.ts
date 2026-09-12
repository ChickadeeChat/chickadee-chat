import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { Peer, PeerId, ServerMessage } from '@chickadee/shared';
import { SOUNDBOARD_RATE_LIMIT } from '../config';
import {
  resetState,
  roomSoundboardOff,
  rooms,
  soundboardMutes,
  spaceConnections,
  spaceOwners,
  spacePresence,
  type Connection,
} from '../state';
import { handleSetRoomSoundboard, handleSetSoundboardMute } from './moderation';
import { handleSoundboardTrigger } from './soundboard';

const SPACE = 'space-1';
const ROOM = 'space-1:general';
const OTHER_ROOM = 'space-1:gaming';

class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];
  send(payload: string): void { this.sent.push(JSON.parse(payload) as ServerMessage); }
  close(): void {}
  removeAllListeners(): void {}
  triggers(): Extract<ServerMessage, { type: 'soundboard-trigger' }>[] {
    return this.sent.filter((m) => m.type === 'soundboard-trigger') as Extract<ServerMessage, { type: 'soundboard-trigger' }>[];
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

const fire = (conn: Connection): void => handleSoundboardTrigger(conn, 'preset', 'clip-1');

afterEach(() => resetState());

describe('handleSoundboardTrigger', () => {
  it('relays to the room but never echoes the sender', () => {
    const mod = join('mod', 'user-mod');
    const listener = join('b', 'user-b');

    fire(mod);

    expect(listener.fake.triggers()).toHaveLength(1);
    expect(listener.fake.triggers()[0].from).toBe('mod');
    expect(mod.fake.triggers()).toHaveLength(0);
  });

  it('drops a trigger from a connection with no room', () => {
    const listener = join('b', 'user-b');
    const lobby = join('a', 'user-a', null);

    fire(lobby);

    expect(listener.fake.triggers()).toHaveLength(0);
  });

  it('drops a muted user, and only that user', () => {
    const mod = join('mod', 'user-mod');
    const noisy = join('a', 'user-a');
    const listener = join('b', 'user-b');
    handleSetSoundboardMute(mod, 'user-a', true);

    fire(noisy);
    expect(listener.fake.triggers()).toHaveLength(0);

    fire(listener);
    expect(noisy.fake.triggers()).toHaveLength(1);
  });

  it('unmuting restores the user', () => {
    const mod = join('mod', 'user-mod');
    const noisy = join('a', 'user-a');
    const listener = join('b', 'user-b');

    handleSetSoundboardMute(mod, 'user-a', true);
    handleSetSoundboardMute(mod, 'user-a', false);
    fire(noisy);

    expect(listener.fake.triggers()).toHaveLength(1);
  });

  it('the room-wide switch binds the moderator who flipped it too', () => {
    const mod = join('mod', 'user-mod');
    const listener = join('b', 'user-b');
    handleSetRoomSoundboard(mod, 'general', false);

    fire(mod);
    fire(listener);

    expect(listener.fake.triggers()).toHaveLength(0);
    expect(mod.fake.triggers()).toHaveLength(0);
  });

  it('rate-limits a flood without closing the socket', () => {
    const noisy = join('mod', 'user-mod');
    const listener = join('b', 'user-b');

    for (let i = 0; i < SOUNDBOARD_RATE_LIMIT + 10; i += 1) fire(noisy);

    expect(listener.fake.triggers()).toHaveLength(SOUNDBOARD_RATE_LIMIT);
    expect(noisy.socket.readyState).toBe(1);
  });

  // The window is charged only where a trigger would otherwise have been
  // relayed, so being muted can never eat the budget a later unmute needs.
  it('a muted user spends no rate budget', () => {
    const mod = join('mod', 'user-mod');
    const noisy = join('a', 'user-a');
    const listener = join('b', 'user-b');

    handleSetSoundboardMute(mod, 'user-a', true);
    for (let i = 0; i < SOUNDBOARD_RATE_LIMIT + 10; i += 1) fire(noisy);
    handleSetSoundboardMute(mod, 'user-a', false);
    fire(noisy);

    expect(listener.fake.triggers()).toHaveLength(1);
  });
});

describe('soundboard moderation authority', () => {
  it('a plain member can neither mute nor disable', () => {
    join('mod', 'user-mod');
    const member = join('a', 'user-a');
    join('b', 'user-b');

    handleSetSoundboardMute(member, 'user-b', true);
    handleSetRoomSoundboard(member, 'general', false);

    expect(soundboardMutes.size).toBe(0);
    expect(roomSoundboardOff.size).toBe(0);
    expect(member.fake.sent).toEqual([]);
  });

  it('a moderator cannot reach outside their own room', () => {
    const mod = join('mod', 'user-mod');
    join('outsider', 'user-outsider', OTHER_ROOM);

    handleSetSoundboardMute(mod, 'user-outsider', true);
    handleSetRoomSoundboard(mod, 'gaming', false);

    expect(soundboardMutes.size).toBe(0);
    expect(roomSoundboardOff.size).toBe(0);
  });

  // The actor's room and the target's are the same for a moderator, but an
  // owner may act across rooms — keying on the actor's would file the mute
  // against a room the target is not in and still report success.
  it('an owner muting across rooms files it against the TARGET room', () => {
    const owner = join('owner', 'user-owner', OTHER_ROOM);
    spaceOwners.set(SPACE, 'user-owner');
    join('mod', 'user-mod');
    const noisy = join('a', 'user-a');
    const listener = join('b', 'user-b');

    handleSetSoundboardMute(owner, 'user-a', true);

    expect(soundboardMutes.has(`${ROOM}:user-a`)).toBe(true);
    expect(soundboardMutes.has(`${OTHER_ROOM}:user-a`)).toBe(false);
    fire(noisy);
    expect(listener.fake.triggers()).toHaveLength(0);
  });

  it('a target with no room has no soundboard to mute', () => {
    const owner = join('owner', 'user-owner');
    spaceOwners.set(SPACE, 'user-owner');
    join('lobby', 'user-lobby', null);

    handleSetSoundboardMute(owner, 'user-lobby', true);

    expect(soundboardMutes.size).toBe(0);
  });

  it('the owner reaches any room, unlike the moderator', () => {
    const owner = join('owner', 'user-owner', OTHER_ROOM);
    spaceOwners.set(SPACE, 'user-owner');
    join('mod', 'user-mod');

    handleSetRoomSoundboard(owner, 'general', false);

    expect(roomSoundboardOff.has(ROOM)).toBe(true);
  });

  it('announces a grant to the room rather than enforcing it silently', () => {
    const mod = join('mod', 'user-mod');
    const target = join('a', 'user-a');

    handleSetSoundboardMute(mod, 'user-a', true);

    // The target's own client has to learn it, or it plays to itself. The bare
    // room id goes on the wire; the composite key stays server-side.
    const expected = { type: 'soundboard-mute-state', room: 'general', userId: 'user-a', muted: true };
    expect(target.fake.sent).toContainEqual(expected);
    expect(mod.fake.sent).toContainEqual(expected);
  });

  it('a no-op repeat announces nothing', () => {
    const mod = join('mod', 'user-mod');
    const target = join('a', 'user-a');

    handleSetSoundboardMute(mod, 'user-a', true);
    handleSetRoomSoundboard(mod, 'general', false);
    target.fake.sent.length = 0;
    handleSetSoundboardMute(mod, 'user-a', true);
    handleSetRoomSoundboard(mod, 'general', false);

    expect(target.fake.sent).toEqual([]);
  });

  it('only an ACTIVE room can be switched off, so no state outlives its room', () => {
    const owner = join('owner', 'user-owner');
    spaceOwners.set(SPACE, 'user-owner');

    handleSetRoomSoundboard(owner, 'empty-room', false);

    expect(roomSoundboardOff.size).toBe(0);
  });
});
