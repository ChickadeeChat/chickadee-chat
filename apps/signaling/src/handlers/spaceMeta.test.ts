import { afterEach, describe, expect, it } from 'vitest';
import type { Room } from '@chickadee/shared';
import { resetState, roomChat, serverInfo, spaceBanners, spaceNames, spaceOwners, spaceRoomsRev, spaces, type Connection } from '../state';
import { TEST_BOX as BOX, TEST_SPACE, deliver, member, type FakeSocket } from './sessionFakes';
import { handleUpdateRooms } from './spaceMeta';

const SPACE = TEST_SPACE;
const GENERAL: Room = { id: 'general', box: 'box' };
const GAMING: Room = { id: 'gaming', box: 'box' };

afterEach(() => resetState());

const update = (conn: Connection, list: Room[]) => handleUpdateRooms(conn, list, spaceRoomsRev.get(SPACE) ?? 0);

describe('handleUpdateRooms: deleting a room empties its session', () => {
  it('moves everyone inside out with a room-deleted kick, but not the sender', () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'gaming');
    const guest = member('guest', 'gaming');
    const bystander = member('bystander', 'general');

    update(owner, [GENERAL]);

    expect(guest.fake.first('kicked')).toMatchObject({ scope: 'room', room: 'gaming', reason: 'room-deleted' });
    expect(guest.room).toBeNull();
    expect(owner.fake.has('kicked')).toBe(false);
    expect(bystander.fake.has('kicked')).toBe(false);
    expect(bystander.room).toBe(`${SPACE}:general`);
  });

  it('touches no session when the update is refused', () => {
    spaces.set(SPACE, [GAMING]);
    const plain = member('plain', null);
    const guest = member('guest', 'gaming');

    update(plain, []);

    expect(guest.fake.has('kicked')).toBe(false);
    expect(guest.room).toBe(`${SPACE}:gaming`);
  });
});

describe('chat: the reaction flag relays as true or not at all', () => {
  const chatsTo = (c: { fake: FakeSocket }) => c.fake.sent.filter((m) => m.type === 'chat');

  it('relays a reaction as true, and a box with any other flag as a line, without the key', () => {
    spaces.set(SPACE, [GENERAL]);
    const ada = member('ada', 'general');
    const bob = member('bob', 'general');

    deliver(ada, { type: 'chat', mid: 'm1', box: BOX, reaction: { padding: 'x'.repeat(1000) } });
    deliver(ada, { type: 'chat', mid: 'm2', box: BOX, reaction: true });

    expect(chatsTo(bob).map((m) => m.type === 'chat' && 'reaction' in m && m.reaction)).toEqual([false, true]);
  });

  it('a text line carries no reaction key', () => {
    spaces.set(SPACE, [GENERAL]);
    const ada = member('ada', 'general');
    const bob = member('bob', 'general');

    deliver(ada, { type: 'chat', box: BOX, mid: 'm1' });

    expect(chatsTo(bob)[0]).not.toHaveProperty('reaction');
  });
});

describe('handleUpdateRooms: saved room features', () => {
  const chats = (c: { fake: FakeSocket }, reaction: boolean) =>
    c.fake.sent.filter((m) => m.type === 'chat' && 'reaction' in m === reaction);
  const say = (c: Connection) => deliver(c, { type: 'chat', box: BOX, mid: 'm1' });
  const react = (c: Connection) => deliver(c, { type: 'chat', mid: 'r1', box: BOX, reaction: true });

  it('chat off drops messages and keeps reactions, reactions off the reverse, the owner bound too', () => {
    spaces.set(SPACE, [GENERAL]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'general');
    const guest = member('guest', 'general');

    update(owner, [{ ...GENERAL, featuresOff: ['chat'] }]);
    say(owner);
    react(owner);
    expect(chats(guest, false)).toEqual([]);
    expect(chats(guest, true)).toHaveLength(1);

    update(owner, [{ ...GENERAL, featuresOff: ['reactions'] }]);
    say(guest);
    react(guest);
    expect(chats(owner, false)).toHaveLength(1);
    expect(chats(owner, true)).toEqual([]);
  });

  it("switching a room's chat off drops its catch-up, and only that room's", () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'general');
    const gamer = member('gamer', 'gaming');
    say(owner);
    say(gamer);

    update(owner, [{ ...GENERAL, featuresOff: ['reactions'] }, GAMING]);
    expect(roomChat.has(`${SPACE}:general`)).toBe(true);
    update(owner, [{ ...GENERAL, featuresOff: ['chat', 'reactions'] }, GAMING]);
    expect(roomChat.has(`${SPACE}:general`)).toBe(false);
    expect(roomChat.has(`${SPACE}:gaming`)).toBe(true);
  });
});

describe('handleUpdateRooms: two writers whose lists cross', () => {
  const den: Room = { id: 'den', box: 'box' };

  it("keeps a room a member just created when the owner's edit was built on the list before it", () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'general');
    const maker = member('maker', 'general');

    handleUpdateRooms(maker, [GENERAL, GAMING, den], 0);
    deliver(maker, { type: 'join-room', room: 'den' });
    expect(maker.room).toBe(`${SPACE}:den`);
    handleUpdateRooms(owner, [GENERAL, { ...GAMING, userLimit: 4 }], 0);

    expect(spaces.get(SPACE)?.some((r) => r.id === 'den')).toBe(true);
  });

  it('answers the refused writer alone with the current list and revision', () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'general');
    const maker = member('maker', 'general');

    handleUpdateRooms(maker, [GENERAL, GAMING, den], 0);
    const before = maker.fake.of('rooms-updated').length;
    handleUpdateRooms(owner, [GENERAL], 0);

    expect(owner.fake.of('rooms-updated').at(-1)).toMatchObject({ type: 'rooms-updated', spaceId: SPACE, rooms: [GENERAL, GAMING, den], rev: 1 });
    expect(maker.fake.of('rooms-updated')).toHaveLength(before);
  });

  it("accepts a writer's second edit once it is built on the revision its first one made", () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'general');
    const guest = member('guest', 'general');

    handleUpdateRooms(owner, [GENERAL], 0);
    handleUpdateRooms(owner, [GENERAL, den], 1);

    expect(spaces.get(SPACE)?.map((r) => r.id)).toEqual(['general', 'den']);
    expect(guest.fake.of('rooms-updated').at(-1)).toMatchObject({ rev: 2 });
  });
});

describe('on a backup host', () => {
  afterEach(() => {
    serverInfo.backup = () => false;
  });

  it('takes no room list, name, banner, accent or claim, and resyncs the room list to its sender', () => {
    serverInfo.backup = (id) => id === SPACE;
    spaceOwners.set(SPACE, 'user-owner');
    spaces.set(SPACE, [GENERAL]);
    const owner = member('owner', null);
    update(owner, [GENERAL, GAMING]);
    expect(spaces.get(SPACE)).toEqual([GENERAL]);
    expect(owner.fake.first('rooms-updated')?.rooms).toEqual([GENERAL]);

    deliver(owner, { type: 'rename-space', box: BOX });
    deliver(owner, { type: 'set-banner', box: BOX });
    expect(spaceNames.has(SPACE)).toBe(false);
    expect(spaceBanners.has(SPACE)).toBe(false);

    spaceOwners.delete(SPACE);
    deliver(member('claimant', null), { type: 'claim-ownership' });
    expect(spaceOwners.has(SPACE)).toBe(false);
  });
});
