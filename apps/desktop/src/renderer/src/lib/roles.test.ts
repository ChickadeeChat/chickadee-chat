// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import type { SignalingState } from '../hooks/useSignaling';
import { roleOf, selectModeratorUserId } from './roles';

describe('roleOf', () => {
  it.each([
    ['owner', 'u1', 'u1', 'u2', 'owner'],
    ['moderator', 'u2', 'u1', 'u2', 'moderator'],
    ['both is owner', 'u1', 'u1', 'u1', 'owner'],
    ['neither', 'u3', 'u1', 'u2', null],
  ] as const)('%s', (_name, userId, owner, mod, expected) => {
    expect(roleOf(userId, owner, mod)).toBe(expected);
  });

  it('gives an unowned Space and an empty id no role', () => {
    expect(roleOf('u1', null, null)).toBeNull();
    expect(roleOf('', null, null)).toBeNull();
  });
});

describe('selectModeratorUserId', () => {
  const state = (moderatorId: string | null): SignalingState =>
    ({ selfId: 'my-session', moderatorId, peers: [{ id: 'their-session', userId: 'them' }] }) as SignalingState;

  it('names the moderator by userId, from the roster or as ourselves', () => {
    expect(selectModeratorUserId(state('their-session'), 'me')).toBe('them');
    expect(selectModeratorUserId(state('my-session'), 'me')).toBe('me');
    expect(selectModeratorUserId(state(null), 'me')).toBeNull();
  });
});
