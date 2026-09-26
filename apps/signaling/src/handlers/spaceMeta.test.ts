import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { Peer, PeerId, Room, ServerMessage } from '@chickadee/shared';
import { resetState, rooms, spaceConnections, spaceOwners, spacePresence, spaces, type Connection } from '../state';
import { handleChat } from './mirrors';
import { handleUpdateRooms } from './spaceMeta';

const SPACE = 'space-1';
const GENERAL: Room = { id: 'general', label: 'General', icon: 'i' };
const GAMING: Room = { id: 'gaming', label: 'Gaming', icon: 'i' };

class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];
  send(payload: string): void { this.sent.push(JSON.parse(payload) as ServerMessage); }
  close(): void {}
  removeAllListeners(): void {}
  has(type: ServerMessage['type']): boolean { return this.sent.some((m) => m.type === type); }
  first<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }> | undefined {
    return this.sent.find((m) => m.type === type) as Extract<ServerMessage, { type: T }> | undefined;
  }
}

/** Register a connection in the room + space maps, as handleJoin would. */
function join(id: string, userId: string, room: string | null): Connection & { fake: FakeSocket } {
  const fake = new FakeSocket();
  const fullRoomId = room ? `${SPACE}:${room}` : null;
  const conn = {
    socket: fake as unknown as WebSocket,
    peer: { id, userId, displayName: userId } as Peer,
    space: SPACE,
    room: fullRoomId,
    fake,
  };
  if (fullRoomId) {
    const members = rooms.get(fullRoomId) ?? new Map<PeerId, Connection>();
    members.set(id, conn);
    rooms.set(fullRoomId, members);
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

describe('handleUpdateRooms: deleting a room empties its session', () => {
  it('moves everyone inside out with a room-deleted kick, but not the sender', () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = join('o', 'user-owner', 'gaming');
    const guest = join('g', 'user-guest', 'gaming');
    const bystander = join('b', 'user-bystander', 'general');

    handleUpdateRooms(owner, [GENERAL]);

    expect(guest.fake.first('kicked')).toMatchObject({ scope: 'room', room: 'gaming', reason: 'room-deleted' });
    expect(guest.room).toBeNull();
    expect(owner.fake.has('kicked')).toBe(false);
    expect(bystander.fake.has('kicked')).toBe(false);
    expect(bystander.room).toBe(`${SPACE}:general`);
  });

  it('touches no session when the update is refused', () => {
    spaces.set(SPACE, [GAMING]);
    const member = join('m', 'user-member', null);
    const guest = join('g', 'user-guest', 'gaming');

    handleUpdateRooms(member, []);

    expect(guest.fake.has('kicked')).toBe(false);
    expect(guest.room).toBe(`${SPACE}:gaming`);
  });
});

describe('handleChat: the reaction flag relays as true or not at all', () => {
  const chatsTo = (c: { fake: FakeSocket }) => c.fake.sent.filter((m) => m.type === 'chat');

  it('relays a reaction as true, never the value sent', () => {
    spaces.set(SPACE, [GENERAL]);
    const ada = join('a', 'user-ada', 'general');
    const bob = join('b', 'user-bob', 'general');

    handleChat(ada, '🎉', { padding: 'x'.repeat(1000) } as never, undefined, undefined, undefined);
    handleChat(ada, '🎉', true, undefined, undefined, undefined);

    expect(chatsTo(bob).map((m) => m.type === 'chat' && m.reaction)).toEqual([undefined, true]);
  });

  it('a text line carries no reaction key', () => {
    spaces.set(SPACE, [GENERAL]);
    const ada = join('a', 'user-ada', 'general');
    const bob = join('b', 'user-bob', 'general');

    handleChat(ada, 'hi', undefined, undefined, undefined, undefined);

    expect(chatsTo(bob)[0]).not.toHaveProperty('reaction');
  });
});

describe('handleUpdateRooms: saved room features', () => {
  const chats = (c: { fake: FakeSocket }, reaction: boolean) =>
    c.fake.sent.filter((m) => m.type === 'chat' && Boolean(m.reaction) === reaction);
  const say = (c: Connection) => handleChat(c, 'hi', undefined, undefined, undefined, undefined);
  const react = (c: Connection) => handleChat(c, '🎉', true, undefined, undefined, undefined);

  it('chat off drops messages and keeps reactions, reactions off the reverse, the owner bound too', () => {
    spaces.set(SPACE, [GENERAL]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = join('o', 'user-owner', 'general');
    const guest = join('g', 'user-guest', 'general');

    handleUpdateRooms(owner, [{ ...GENERAL, featuresOff: ['chat'] }]);
    say(owner);
    react(owner);
    expect(chats(guest, false)).toEqual([]);
    expect(chats(guest, true)).toHaveLength(1);

    handleUpdateRooms(owner, [{ ...GENERAL, featuresOff: ['reactions'] }]);
    say(guest);
    react(guest);
    expect(chats(owner, false)).toHaveLength(1);
    expect(chats(owner, true)).toEqual([]);
  });
});
