// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { Peer, Room } from '@chickadee/shared';
import { resetPresence, writePresence } from '../lib/presence';
import { useModerationActions, type ModerationActionsArgs } from './useModerationActions';

const base: ModerationActionsArgs = {
  spaceOwnerId: 'owner',
  userId: 'me',
  send: vi.fn(),
};

beforeEach(() => {
  resetPresence();
  writePresence((s) => ({ ...s, selfId: 'my-session', peers: [{ id: 'their-session', userId: 'them' } as Peer] }));
});

/** `moderatorId` is the room's moderator session as presence reports it. */
function actions({ moderatorId = null, ...args }: Partial<ModerationActionsArgs> & { moderatorId?: string | null }) {
  writePresence((s) => ({ ...s, moderatorId }));
  return renderHook(() => useModerationActions({ ...base, ...args })).result.current;
}

describe('useModerationActions', () => {
  it('lets a room moderator kick and mute inside their room, never the owner or themselves', () => {
    const { can } = actions({ moderatorId: 'my-session' });
    expect(can('kick-room', { userId: 'them', inMyRoom: true })).toBe(true);
    expect(can('mute-soundboard', { userId: 'them', inMyRoom: true })).toBe(true);
    expect(can('kick-room', { userId: 'them', inMyRoom: false })).toBe(false);
    expect(can('kick-room', { userId: 'owner', inMyRoom: true })).toBe(false);
    expect(can('kick-room', { userId: 'me', inMyRoom: true })).toBe(false);
    expect(can('ban', { userId: 'them', inMyRoom: true })).toBe(false);
  });

  it('lets a room moderator lock only their own room', () => {
    const { can } = actions({ moderatorId: 'my-session' });
    expect(can('lock-room', { inMyRoom: true })).toBe(true);
    expect(can('lock-room', { inMyRoom: false })).toBe(false);
  });

  it('names the moderator by userId, from the roster or as ourselves', () => {
    expect(actions({ moderatorId: 'their-session' }).moderatorUserId).toBe('them');
    expect(actions({ moderatorId: 'my-session' }).moderatorUserId).toBe('me');
    expect(actions({}).moderatorUserId).toBeNull();
  });

  it('lets the owner act across rooms, never on themselves', () => {
    const { can } = actions({ spaceOwnerId: 'me' });
    expect(can('kick-room', { userId: 'them', inMyRoom: false })).toBe(true);
    expect(can('ban', { userId: 'them', inMyRoom: false })).toBe(true);
    expect(can('lock-room', { inMyRoom: false })).toBe(true);
    expect(can('ban', { userId: 'me', inMyRoom: true })).toBe(false);
  });

  it('gives a plain member nothing', () => {
    const { can } = actions({});
    expect(can('kick-room', { userId: 'them', inMyRoom: true })).toBe(false);
    expect(can('lock-room', { inMyRoom: true })).toBe(false);
  });

  it('lets the owner manage every room and a member only one they created', () => {
    const mine: Room = { id: 'mine', label: 'Mine', icon: 'sofa', createdBy: 'me' };
    const theirs: Room = { id: 'theirs', label: 'Theirs', icon: 'dice', createdBy: 'them' };
    expect(actions({ spaceOwnerId: 'me' }).canManageRoom(theirs)).toBe(true);
    expect(actions({}).canManageRoom(mine)).toBe(true);
    expect(actions({}).canManageRoom(theirs)).toBe(false);
  });
});
