import { afterEach, describe, expect, it } from 'vitest';
import type { Room } from '@chickadee/shared';
import { resetState, roomChat, spaceOwners, spaces, type Connection } from '../state';
import { TEST_BOX as BOX, TEST_SPACE, deliver, member, type FakeSocket } from './deliver';
import { handleUpdateRooms } from './spaceMeta';

const SPACE = TEST_SPACE;
const GENERAL: Room = { id: 'general', box: 'box' };
const GAMING: Room = { id: 'gaming', box: 'box' };

afterEach(() => resetState());

describe('handleUpdateRooms: deleting a room empties its session', () => {
  it('moves everyone inside out with a room-deleted kick, but not the sender', () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'gaming');
    const guest = member('guest', 'gaming');
    const bystander = member('bystander', 'general');

    handleUpdateRooms(owner, [GENERAL]);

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

    handleUpdateRooms(plain, []);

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

  it("switching a room's chat off drops its catch-up, and only that room's", () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'general');
    const gamer = member('gamer', 'gaming');
    say(owner);
    say(gamer);

    handleUpdateRooms(owner, [{ ...GENERAL, featuresOff: ['reactions'] }, GAMING]);
    expect(roomChat.has(`${SPACE}:general`)).toBe(true);
    handleUpdateRooms(owner, [{ ...GENERAL, featuresOff: ['chat', 'reactions'] }, GAMING]);
    expect(roomChat.has(`${SPACE}:general`)).toBe(false);
    expect(roomChat.has(`${SPACE}:gaming`)).toBe(true);
  });
});

describe('handleUpdateRooms: two writers whose lists cross', () => {
  // Lifecycle hunt L8: passes once a list built before another member's change no longer replaces it.
  it.fails("keeps a room a member just created when the owner's edit was built on the list before it", () => {
    spaces.set(SPACE, [GENERAL, GAMING]);
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner', 'general');
    const maker = member('maker', 'general');
    const den: Room = { id: 'den', box: 'box' };

    handleUpdateRooms(maker, [GENERAL, GAMING, den]);
    deliver(maker, { type: 'join-room', room: 'den' });
    expect(maker.room).toBe(`${SPACE}:den`);
    handleUpdateRooms(owner, [GENERAL, { ...GAMING, userLimit: 4 }]);

    expect(spaces.get(SPACE)?.some((r) => r.id === 'den')).toBe(true);
  });
});
