import { describe, expect, it } from 'vitest';
import type { SpaceInfo } from './settings';
import { spaceJoinFieldsOf, spaceSeedOf, wireRooms } from './spaceSeed';

const room = { id: 'general', label: 'General', icon: 'x', box: 'BOX' };
const bare = { id: 's', name: 'S', rooms: [room] } as unknown as SpaceInfo;
const full = {
  ...bare,
  ownerId: 'owner',
  ownerChain: [{ gen: 1, ownerId: 'owner', sig: 'sig' }],
  boxes: { name: 'NAME', bannerDataUrl: 'BANNER', uiAccentColor: 'ACCENT' },
  bannedUsers: [{ userId: 'bad', nameBox: 'NB' }],
  locked: true,
  fallbackSignalingUrls: ['wss://b'],
} as unknown as SpaceInfo;
const mark = { spaceId: 'old', ownerId: 'o', sig: 's' };

describe('wireRooms', () => {
  it('strips the local fields and is null while a room has no box', () => {
    expect(wireRooms([room])).toEqual([{ id: 'general', box: 'BOX' }]);
    expect(wireRooms([{ ...room, box: undefined }])).toBeNull();
  });
});

describe('spaceJoinFieldsOf', () => {
  it('omits what is absent', () => {
    expect(spaceJoinFieldsOf(bare, [])).toEqual({ rooms: [{ id: 'general', box: 'BOX' }], ownerId: null });
    expect(spaceJoinFieldsOf(undefined, [])).toEqual({ rooms: [], ownerId: null });
  });

  it('carries the owner, chain, boxes and moved marks', () => {
    expect(spaceJoinFieldsOf(full, [mark])).toEqual({
      rooms: [{ id: 'general', box: 'BOX' }],
      ownerId: 'owner',
      ownerChain: full.ownerChain,
      bannerBox: 'BANNER',
      uiAccentBox: 'ACCENT',
      movedFrom: [mark],
    });
  });
});

describe('spaceSeedOf', () => {
  it('carries bans, every switch, backups and the name box', () => {
    expect(spaceSeedOf(full)).toEqual({
      id: 's',
      rooms: [{ id: 'general', box: 'BOX' }],
      ownerId: 'owner',
      ownerChain: full.ownerChain,
      bannerBox: 'BANNER',
      uiAccentBox: 'ACCENT',
      bannedUsers: [{ userId: 'bad', nameBox: 'NB' }],
      switches: { locked: true, sharedFoldersOff: false, spaceChatOff: false },
      fallbackUrls: ['wss://b'],
      spaceNameBox: 'NAME',
    });
  });

  it('carries the ledger when the record holds one', () => {
    const ledger = { gen: 0, rev: 1, hosts: [], bans: [], switches: {}, sig: 'sig' };
    expect(spaceSeedOf({ ...full, ledger })).toMatchObject({ ledger });
    expect('ledger' in spaceSeedOf(full)).toBe(false);
  });

  it('defaults a bare record and leaves the name box off', () => {
    const seed = spaceSeedOf(bare);
    expect(seed).toMatchObject({ bannedUsers: [], fallbackUrls: [], switches: { locked: false, sharedFoldersOff: false, spaceChatOff: false } });
    expect('spaceNameBox' in seed).toBe(false);
    expect('movedFrom' in seed).toBe(false);
  });
});
