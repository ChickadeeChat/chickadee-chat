// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { Room } from '@chickadee/shared';
import { useModerationActions, type ModerationActionsArgs } from './useModerationActions';

const base: ModerationActionsArgs = {
  spaceOwnerId: 'owner',
  userId: 'me',
  selfId: 'my-session',
  moderatorId: null,
  peers: [],
  send: vi.fn(),
};

function actions(args: Partial<ModerationActionsArgs>) {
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
