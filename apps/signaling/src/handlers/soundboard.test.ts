import { afterEach, describe, expect, it } from 'vitest';
import { SOUNDBOARD_RATE_LIMIT, SOUNDBOARD_STOP_RATE_LIMIT } from '../config';
import {
  resetState,
  soundboardMutes,
  spaceOwners,
  spaces,
  type Connection,
} from '../state';
import { handleSetSoundboardMute } from './moderation';
import { handleSoundboardStop, handleSoundboardTrigger } from './soundboard';
import { TEST_SPACE, member } from './deliver';

const SPACE = TEST_SPACE;
const ROOM = 'space-1:general';
const OTHER_ROOM = 'space-1:gaming';

const fire = (conn: Connection): void => handleSoundboardTrigger(conn, 'preset', 'clip-1');

afterEach(() => resetState());

describe('handleSoundboardTrigger', () => {
  it('relays to the room but never echoes the sender', () => {
    const mod = member('mod');
    const listener = member('b');

    fire(mod);

    expect(listener.fake.of('soundboard-trigger')).toHaveLength(1);
    expect(listener.fake.of('soundboard-trigger')[0].from).toBe(mod.peer.id);
    expect(mod.fake.of('soundboard-trigger')).toHaveLength(0);
  });

  it('drops a trigger from a connection with no room', () => {
    const listener = member('b');
    const lobby = member('a', null);

    fire(lobby);

    expect(listener.fake.of('soundboard-trigger')).toHaveLength(0);
  });

  it('drops a muted user, and only that user', () => {
    const mod = member('mod');
    const noisy = member('a');
    const listener = member('b');
    handleSetSoundboardMute(mod, 'user-a', true);

    fire(noisy);
    expect(listener.fake.of('soundboard-trigger')).toHaveLength(0);

    fire(listener);
    expect(noisy.fake.of('soundboard-trigger')).toHaveLength(1);
  });

  it('unmuting restores the user', () => {
    const mod = member('mod');
    const noisy = member('a');
    const listener = member('b');

    handleSetSoundboardMute(mod, 'user-a', true);
    handleSetSoundboardMute(mod, 'user-a', false);
    fire(noisy);

    expect(listener.fake.of('soundboard-trigger')).toHaveLength(1);
  });

  it("a room's saved soundboard switch drops every trigger, the owner's included", () => {
    spaceOwners.set(SPACE, 'user-owner');
    const owner = member('owner');
    const listener = member('b');
    spaces.set(SPACE, [{ id: 'general', label: 'General', icon: 'i', featuresOff: ['soundboard'] }]);

    fire(owner);
    fire(listener);

    expect(listener.fake.of('soundboard-trigger')).toHaveLength(0);
    expect(owner.fake.of('soundboard-trigger')).toHaveLength(0);
  });

  it('reads the switch off the room the sender is in, not any room in the Space', () => {
    const noisy = member('a');
    const listener = member('b');
    spaces.set(SPACE, [
      { id: 'general', label: 'General', icon: 'i' },
      { id: 'gaming', label: 'Gaming', icon: 'i', featuresOff: ['soundboard'] },
    ]);

    fire(noisy);

    expect(listener.fake.of('soundboard-trigger')).toHaveLength(1);
  });

  it('rate-limits a flood without closing the socket', () => {
    const noisy = member('mod');
    const listener = member('b');

    for (let i = 0; i < SOUNDBOARD_RATE_LIMIT + 10; i += 1) fire(noisy);

    expect(listener.fake.of('soundboard-trigger')).toHaveLength(SOUNDBOARD_RATE_LIMIT);
    expect(noisy.socket.readyState).toBe(1);
  });

  // The window is charged only where a trigger would otherwise have been
  // relayed, so being muted can never eat the budget a later unmute needs.
  it('a muted user spends no rate budget', () => {
    const mod = member('mod');
    const noisy = member('a');
    const listener = member('b');

    handleSetSoundboardMute(mod, 'user-a', true);
    for (let i = 0; i < SOUNDBOARD_RATE_LIMIT + 10; i += 1) fire(noisy);
    handleSetSoundboardMute(mod, 'user-a', false);
    fire(noisy);

    expect(listener.fake.of('soundboard-trigger')).toHaveLength(1);
  });
});

describe('handleSoundboardStop', () => {
  it('relays to the room but never echoes the sender', () => {
    const a = member('a');
    const listener = member('b');

    handleSoundboardStop(a);

    expect(listener.fake.of('soundboard-stop')).toEqual([{ type: 'soundboard-stop', from: a.peer.id }]);
    expect(a.fake.of('soundboard-stop')).toHaveLength(0);
  });

  it('lets a muted user stop, and has a budget of its own', () => {
    const mod = member('mod');
    const noisy = member('a');
    const listener = member('b');
    for (let i = 0; i < SOUNDBOARD_RATE_LIMIT + 10; i += 1) fire(noisy);
    handleSetSoundboardMute(mod, 'user-a', true);

    handleSoundboardStop(noisy);

    expect(listener.fake.of('soundboard-stop')).toHaveLength(1);
  });

  it("drops a stop in a room whose soundboard is off, or from the lobby", () => {
    const a = member('a');
    const lobby = member('c', null);
    const listener = member('b');
    spaces.set(SPACE, [{ id: 'general', label: 'General', icon: 'i', featuresOff: ['soundboard'] }]);

    handleSoundboardStop(a);
    handleSoundboardStop(lobby);

    expect(listener.fake.of('soundboard-stop')).toHaveLength(0);
  });

  it('rate-limits a flood without closing the socket', () => {
    const a = member('a');
    const listener = member('b');

    for (let i = 0; i < SOUNDBOARD_STOP_RATE_LIMIT + 10; i += 1) handleSoundboardStop(a);

    expect(listener.fake.of('soundboard-stop')).toHaveLength(SOUNDBOARD_STOP_RATE_LIMIT);
    expect(a.socket.readyState).toBe(1);
  });
});

describe('soundboard moderation authority', () => {
  it('a plain member cannot mute', () => {
    member('mod');
    const plain = member('a');
    member('b');

    handleSetSoundboardMute(plain, 'user-b', true);

    expect(soundboardMutes.size).toBe(0);
    expect(plain.fake.sent).toEqual([]);
  });

  it('a moderator cannot reach outside their own room', () => {
    const mod = member('mod');
    member('outsider', 'gaming');

    handleSetSoundboardMute(mod, 'user-outsider', true);

    expect(soundboardMutes.size).toBe(0);
  });

  // The actor's room and the target's are the same for a moderator, but an
  // owner may act across rooms — keying on the actor's would file the mute
  // against a room the target is not in and still report success.
  it('an owner muting across rooms files it against the TARGET room', () => {
    const owner = member('owner', 'gaming');
    spaceOwners.set(SPACE, 'user-owner');
    member('mod');
    const noisy = member('a');
    const listener = member('b');

    handleSetSoundboardMute(owner, 'user-a', true);

    expect(soundboardMutes.has(`${ROOM}:user-a`)).toBe(true);
    expect(soundboardMutes.has(`${OTHER_ROOM}:user-a`)).toBe(false);
    fire(noisy);
    expect(listener.fake.of('soundboard-trigger')).toHaveLength(0);
  });

  it('a target with no room has no soundboard to mute', () => {
    const owner = member('owner');
    spaceOwners.set(SPACE, 'user-owner');
    member('lobby', null);

    handleSetSoundboardMute(owner, 'user-lobby', true);

    expect(soundboardMutes.size).toBe(0);
  });

  it('announces a grant to the room rather than enforcing it silently', () => {
    const mod = member('mod');
    const target = member('a');

    handleSetSoundboardMute(mod, 'user-a', true);

    // The target's own client has to learn it, or it plays to itself. The bare
    // room id goes on the wire; the composite key stays server-side.
    const expected = { type: 'soundboard-mute-state', room: 'general', userId: 'user-a', muted: true };
    expect(target.fake.sent).toContainEqual(expected);
    expect(mod.fake.sent).toContainEqual(expected);
  });

  it('a no-op repeat announces nothing', () => {
    const mod = member('mod');
    const target = member('a');

    handleSetSoundboardMute(mod, 'user-a', true);
    target.fake.sent.length = 0;
    handleSetSoundboardMute(mod, 'user-a', true);

    expect(target.fake.sent).toEqual([]);
  });
});
