import { describe, expect, it } from 'vitest';
import type { SpaceInfo, SpaceRoom } from './settings';
import { mergeRooms, seedOntoRecord, spaceJoinFieldsOf, spaceSeedOf, wireRooms, type SpaceSnapshot } from './spaceSeed';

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
const BOX = 'box-a';
const NEW_BOX = 'box-b';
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
  it("carries backups and the name box, and leaves the record's bans and switches to the ledger", () => {
    expect(spaceSeedOf(full)).toEqual({
      id: 's',
      rooms: [{ id: 'general', box: 'BOX' }],
      ownerId: 'owner',
      ownerChain: full.ownerChain,
      bannerBox: 'BANNER',
      uiAccentBox: 'ACCENT',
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
    expect(seed).toMatchObject({ fallbackUrls: [] });
    expect('spaceNameBox' in seed).toBe(false);
    expect('movedFrom' in seed).toBe(false);
  });
});

describe('mergeRooms', () => {
  it("keeps what a room opened to while its box is ours, and marks a changed box, showing our label meanwhile", () => {
    const held: SpaceRoom[] = [
      { id: 'general', box: BOX, label: 'General', icon: 'hash' },
      { id: 'gaming', box: BOX, label: 'Gaming', icon: 'dice' },
    ];
    expect(mergeRooms(held, [{ id: 'general', box: BOX, userLimit: 4 }, { id: 'gaming', box: NEW_BOX }])).toEqual([
      { id: 'general', box: BOX, userLimit: 4, label: 'General', icon: 'hash' },
      { id: 'gaming', box: NEW_BOX, label: 'Gaming', icon: 'dice', sealed: true },
    ]);
  });

  it('shows a room new to us as its place in the list until it opens', () => {
    expect(mergeRooms([], [{ id: 'a', box: BOX }, { id: 'b', box: BOX }])).toEqual([
      { id: 'a', box: BOX, label: 'Room 1', icon: expect.any(String), sealed: true },
      { id: 'b', box: BOX, label: 'Room 2', icon: expect.any(String), sealed: true },
    ]);
  });

  it('keeps a room marked while the box it holds has not opened yet', () => {
    expect(mergeRooms([{ id: 'a', box: BOX, label: 'Room 1', icon: 'i', sealed: true }], [{ id: 'a', box: BOX }])[0]).toMatchObject({ sealed: true });
  });
});

describe('seedOntoRecord', () => {
  const link = (gen: number) => ({ gen, ownerId: 'owner', sig: 'sig' });
  const ledger = (rev: number, gen = 0) => ({ gen, rev, hosts: [], bans: [], switches: {}, sig: 'sig' });
  const snapOf = (over: Partial<SpaceSnapshot> = {}): SpaceSnapshot => ({ ...spaceSeedOf(full), ...over });

  it('changes nothing for a snapshot of the record itself', () => {
    expect(seedOntoRecord(full, spaceSeedOf(full), true)).toBeNull();
    expect(seedOntoRecord(bare, spaceSeedOf(bare), true)).toBeNull();
    expect(seedOntoRecord({ ...full, ledger: ledger(1) }, spaceSeedOf({ ...full, ledger: ledger(1) }), false)).toBeNull();
  });

  it('takes a newer ledger and a later owner generation, and not an older ledger', () => {
    const held = { ...full, ledger: ledger(2) };
    expect(seedOntoRecord(held, snapOf({ ledger: ledger(3) }), false)).toEqual({ ledger: ledger(3) });
    expect(seedOntoRecord(held, snapOf({ ledger: ledger(1) }), false)).toBeNull();
    expect(seedOntoRecord(held, snapOf({ ownerChain: [link(1), link(2)] }), false)).toEqual({ ownerId: 'owner', ownerChain: [link(1), link(2)] });
  });

  it('takes the owner and ledger only, when not primary', () => {
    const snap = snapOf({ ledger: ledger(1), fallbackUrls: ['wss://other'], rooms: [{ id: 'x', box: NEW_BOX }], spaceNameBox: 'N2', bannerBox: null });
    expect(seedOntoRecord(full, snap, false)).toEqual({ ledger: ledger(1) });
  });

  it('takes backups, rooms and boxes when primary: a new room arrives sealed', () => {
    const held = { ...full, rooms: [{ id: 'general', label: 'General', icon: 'x', box: BOX }] } as SpaceInfo;
    const snap = snapOf({ fallbackUrls: ['wss://c'], rooms: [{ id: 'general', box: BOX }, { id: 'new', box: NEW_BOX }], spaceNameBox: 'N2', noteBox: 'NOTE' });
    const patch = seedOntoRecord(held, snap, true)!;
    expect(patch.fallbackSignalingUrls).toEqual(['wss://c']);
    expect(patch.rooms).toEqual([held.rooms[0], { id: 'new', box: NEW_BOX, label: 'Room 2', icon: expect.any(String), sealed: true }]);
    expect(patch.boxes).toMatchObject({ name: 'N2', note: 'NOTE' });
    expect(patch.sealed).toEqual(['name', 'note']);
  });

  it('skips a box the server holds no record of, and clears on null', () => {
    const none = snapOf({ bannerBox: undefined, uiAccentBox: undefined, spaceNameBox: undefined });
    expect(seedOntoRecord(full, none, true)).toBeNull();
    const cleared = seedOntoRecord(full, snapOf({ bannerBox: null }), true)!;
    expect(cleared).toMatchObject({ boxes: { bannerDataUrl: null }, bannerDataUrl: null });
  });
});
