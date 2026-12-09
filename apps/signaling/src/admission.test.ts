import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveStatement, type ClientMessage } from '@chickadee/shared';
import { admitJoin } from './admission';
import { MAX_SPACE_MEMBERS, MAX_STICKY_SPACES } from './config';
import { ROSTER_EXPIRY_MS, markMoved, openLockGrace, resetState, spaceBans, spaceOwners, spaceSwitches, touchStickySpace } from './state';
import { TEST_BOX, TEST_SPACE, member, testIdentity } from './handlers/sessionFakes';
import { endConnection } from './handlers/room';

const SPACE = TEST_SPACE;
const OWNER = 'o'.repeat(43);

const joinOf = (userId = 'user-ada', over: Partial<Extract<ClientMessage, { type: 'join' }>> = {}): Extract<ClientMessage, { type: 'join' }> =>
  ({ type: 'join', spaceId: SPACE, room: null, nameBox: TEST_BOX, userId, rooms: [], ...over }) as Extract<ClientMessage, { type: 'join' }>;

const denial = (reason: string, named: object = {}) => ({ type: 'join-denied', spaceId: SPACE, reason, ...named });

/** Joined for real, then gone: the presence roster still knows the userId. */
function leftMember(name: string): void {
  endConnection(member(name, null), 'closed');
}

afterEach(() => {
  resetState();
  vi.useRealTimers();
});

describe('admitJoin', () => {
  it('admits by default', () => {
    expect(admitJoin(joinOf())).toBeNull();
  });

  describe('a moved Space', () => {
    const MOVER = testIdentity();
    const mark = { spaceId: SPACE, ownerId: MOVER.userId, sig: MOVER.sign(moveStatement(SPACE)), ownerChain: [{ gen: 1, ownerId: MOVER.userId, sig: 's'.repeat(86) }] };

    it('refuses everyone, the owner and a roster member included, naming the mark', () => {
      leftMember('bo');
      markMoved(mark);
      spaceOwners.set(SPACE, MOVER.userId);
      const named = { ownerId: mark.ownerId, ownerChain: mark.ownerChain, sig: mark.sig };
      expect(admitJoin(joinOf('user-new'))).toEqual(denial('space-moved', named));
      expect(admitJoin(joinOf(MOVER.userId))).toEqual(denial('space-moved', named));
      expect(admitJoin(joinOf('user-bo'))).toEqual(denial('space-moved', named));
    });

    it('counts under the owner the join names when the server records none', () => {
      markMoved(mark);
      expect(admitJoin(joinOf('user-new', { ownerId: MOVER.userId }))).toMatchObject({ reason: 'space-moved', sig: mark.sig });
    });

    it('comes before a ban', () => {
      markMoved(mark);
      spaceOwners.set(SPACE, MOVER.userId);
      spaceBans.set(SPACE, new Map([['user-ada', 'Ada']]));
      expect(admitJoin(joinOf())).toMatchObject({ reason: 'space-moved' });
    });
  });

  describe('a ban', () => {
    it('refuses, naming the owner it records and nobody without one', () => {
      spaceBans.set(SPACE, new Map([['user-ada', 'Ada']]));
      expect(admitJoin(joinOf())).toEqual(denial('banned'));
      spaceOwners.set(SPACE, OWNER);
      expect(admitJoin(joinOf())).toEqual(denial('banned', { ownerId: OWNER }));
    });

    it('beats the lock and binds the owner and a roster member', () => {
      leftMember('ada');
      spaceSwitches.set(SPACE, { locked: true });
      spaceOwners.set(SPACE, OWNER);
      spaceBans.set(SPACE, new Map([['user-ada', 'Ada'], [OWNER, 'Owner']]));
      expect(admitJoin(joinOf('user-ada'))).toMatchObject({ reason: 'banned' });
      expect(admitJoin(joinOf(OWNER))).toMatchObject({ reason: 'banned' });
    });
  });

  describe('a lock', () => {
    it('refuses a newcomer but admits the owner and a roster member', () => {
      leftMember('bo');
      spaceSwitches.set(SPACE, { locked: true });
      spaceOwners.set(SPACE, OWNER);
      expect(admitJoin(joinOf('user-new'))).toEqual(denial('space-locked'));
      expect(admitJoin(joinOf(OWNER))).toBeNull();
      expect(admitJoin(joinOf('user-bo'))).toBeNull();
    });

    it("admits a newcomer inside the grace window, and not after it", () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      spaceSwitches.set(SPACE, { locked: true });
      openLockGrace(SPACE);
      expect(admitJoin(joinOf('user-new'))).toBeNull();
      vi.setSystemTime(Date.now() + ROSTER_EXPIRY_MS + 1);
      expect(admitJoin(joinOf('user-new'))).toMatchObject({ reason: 'space-locked' });
    });
  });

  describe('Space capacity', () => {
    const fill = () => {
      for (let i = 0; i < MAX_SPACE_MEMBERS; i++) member(`m${i}`, null);
    };

    it('refuses a newcomer at the cap', () => {
      fill();
      expect(admitJoin(joinOf('user-new'))).toEqual(denial('space-full'));
    });

    it('always readmits a member at the cap', () => {
      fill();
      expect(admitJoin(joinOf('user-m0'))).toBeNull();
      expect(admitJoin(joinOf('user-new'))).toMatchObject({ reason: 'space-full' });
    });
  });

  it("answers 'at-capacity' once the sticky table is full of other Spaces", () => {
    for (let i = 0; i < MAX_STICKY_SPACES; i++) touchStickySpace(`flood-${i}`);
    expect(admitJoin(joinOf())).toBe('at-capacity');
    expect(admitJoin(joinOf('user-ada', { spaceId: 'flood-0' }))).toBeNull();
  });
});
