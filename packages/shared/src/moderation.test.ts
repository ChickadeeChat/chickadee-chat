import { describe, expect, it } from 'vitest';
import { canManageRoom, canModerate, type ModAction } from './moderation';
import type { Room } from './protocol';

describe('canModerate', () => {
  const ALL_ACTIONS: ModAction[] = ['kick-room', 'kick-space', 'ban', 'unban', 'lock-room', 'lock-space', 'transfer', 'set-fallbacks', 'shared-folders', 'mute-soundboard'];
  const nobody = { isOwner: false, isModerator: false, inActorRoom: true, targetIsOwner: false, targetIsSelf: false };
  const owner = { ...nobody, isOwner: true };
  const mod = { ...nobody, isModerator: true };

  it('denies every action to a plain member', () => {
    for (const action of ALL_ACTIONS) {
      expect(canModerate(action, nobody)).toBe(false);
    }
  });

  it('lets only the owner set the Space backup servers, never a room moderator', () => {
    // The list decides where every member's client connects on failover, so it
    // is owner-grade like ban/lock-space, not moderator-grade like lock-room.
    expect(canModerate('set-fallbacks', owner)).toBe(true);
    expect(canModerate('set-fallbacks', mod)).toBe(false);
    expect(canModerate('set-fallbacks', nobody)).toBe(false);
  });

  it('lets only the owner switch shared folders off for the Space', () => {
    expect(canModerate('shared-folders', owner)).toBe(true);
    expect(canModerate('shared-folders', mod)).toBe(false);
    expect(canModerate('shared-folders', nobody)).toBe(false);
  });

  it('grants the owner everything (targets included), except acting on self', () => {
    for (const action of ALL_ACTIONS) {
      expect(canModerate(action, owner)).toBe(true);
    }
    expect(canModerate('kick-room', { ...owner, targetIsSelf: true })).toBe(false);
    expect(canModerate('kick-space', { ...owner, targetIsSelf: true })).toBe(false);
    expect(canModerate('ban', { ...owner, targetIsSelf: true })).toBe(false);
  });

  it('lets the owner act across rooms', () => {
    expect(canModerate('kick-room', { ...owner, inActorRoom: false })).toBe(true);
    expect(canModerate('kick-space', { ...owner, inActorRoom: false })).toBe(true);
    expect(canModerate('ban', { ...owner, inActorRoom: false })).toBe(true);
  });

  it('limits a moderator to the room-scoped actions', () => {
    expect(canModerate('kick-room', mod)).toBe(true);
    expect(canModerate('lock-room', mod)).toBe(true);
    expect(canModerate('mute-soundboard', mod)).toBe(true);
    expect(canModerate('kick-space', mod)).toBe(false);
    expect(canModerate('ban', mod)).toBe(false);
    expect(canModerate('unban', mod)).toBe(false);
    expect(canModerate('lock-space', mod)).toBe(false);
    expect(canModerate('transfer', mod)).toBe(false);
  });

  it('treats a soundboard mute as targeted, so self and the owner are out of reach', () => {
    // Untargeted, anyone could mute themselves into a state only someone else can undo.
    expect(canModerate('mute-soundboard', { ...mod, targetIsSelf: true })).toBe(false);
    expect(canModerate('mute-soundboard', { ...owner, targetIsSelf: true })).toBe(false);
    expect(canModerate('mute-soundboard', { ...mod, targetIsOwner: true })).toBe(false);
    expect(canModerate('mute-soundboard', { ...mod, inActorRoom: false })).toBe(false);
  });

  it('confines a moderator lock to their own room', () => {
    expect(canModerate('lock-room', { ...mod, inActorRoom: false })).toBe(false);
    expect(canModerate('lock-room', { ...owner, inActorRoom: false })).toBe(true);
  });

  it('confines a moderator kick to their own room and shields the owner', () => {
    expect(canModerate('kick-room', { ...mod, inActorRoom: false })).toBe(false);
    expect(canModerate('kick-room', { ...mod, targetIsOwner: true })).toBe(false);
    expect(canModerate('kick-room', { ...mod, targetIsSelf: true })).toBe(false);
  });

  it('an owner who is also the derived moderator keeps full owner power', () => {
    const both = { ...owner, isModerator: true };
    expect(canModerate('ban', both)).toBe(true);
    expect(canModerate('kick-room', { ...both, inActorRoom: false })).toBe(true);
  });
});

describe('canManageRoom', () => {
  const unstamped: Room = { id: 'general', label: 'General', icon: 'chat' };
  const mine: Room = { id: 'my-room', label: 'My Room', icon: 'sofa', createdBy: 'me' };
  const theirs: Room = { id: 'their-room', label: 'Their Room', icon: 'dice', createdBy: 'them' };

  it('lets the owner manage every room, stamped or not', () => {
    for (const room of [unstamped, mine, theirs]) {
      expect(canManageRoom(room, { isOwner: true, userId: 'owner' })).toBe(true);
    }
  });

  it("lets a member manage only a room they created, so an unstamped room is the owner's alone", () => {
    expect(canManageRoom(mine, { isOwner: false, userId: 'me' })).toBe(true);
    expect(canManageRoom(theirs, { isOwner: false, userId: 'me' })).toBe(false);
    expect(canManageRoom(unstamped, { isOwner: false, userId: 'me' })).toBe(false);
  });

  it('gives an anonymous member nothing, even a room stamped with an empty id', () => {
    expect(canManageRoom({ ...unstamped, createdBy: '' }, { isOwner: false, userId: '' })).toBe(false);
  });
});
