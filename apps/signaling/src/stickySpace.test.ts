import { afterEach, describe, expect, it } from 'vitest';
import { ownerStatement } from '@chickadee/shared';
import { resetState, spaceBanners, spaceFallbacks, spaceNames, spaceOwnerChains, spaceOwners, spaceUiAccents, spaces } from './state';
import { member, testIdentity, TEST_BOX as BOX, TEST_ROOMS, TEST_SPACE as SPACE } from './handlers/sessionFakes';
import { adoptSpaceSeed } from './stickySpace';

afterEach(() => resetState());

const CREATOR = testIdentity();
const NEXT = testIdentity();
const link = (gen: number, to: string, by: ReturnType<typeof testIdentity>) => ({ gen, ownerId: to, sig: by.sign(ownerStatement(SPACE, gen, to)) });
const CHAIN = [link(1, NEXT.userId, CREATOR)];

describe('adoptSpaceSeed: the owner', () => {
  it('seeds an unowned Space from an identity key', () => {
    adoptSpaceSeed(SPACE, { ownerId: CREATOR.userId });
    expect(spaceOwners.get(SPACE)).toBe(CREATOR.userId);
  });

  it('ignores an owner that is not an identity key', () => {
    adoptSpaceSeed(SPACE, { ownerId: 'user-ada' });
    expect(spaceOwners.has(SPACE)).toBe(false);
  });

  it('seeds a chain only when it verifies and ends at the owner', () => {
    adoptSpaceSeed(SPACE, { ownerId: CREATOR.userId, ownerChain: CHAIN });
    expect(spaceOwners.has(SPACE)).toBe(false);
    const third = testIdentity();
    const forged = [...CHAIN, { ...link(2, third.userId, NEXT), sig: 'x'.repeat(86) }];
    adoptSpaceSeed(SPACE, { ownerId: third.userId, ownerChain: forged });
    expect(spaceOwners.has(SPACE)).toBe(false);
    adoptSpaceSeed(SPACE, { ownerId: NEXT.userId, ownerChain: CHAIN });
    expect(spaceOwners.get(SPACE)).toBe(NEXT.userId);
    expect(spaceOwnerChains.get(SPACE)).toEqual(CHAIN);
  });

  it('advances an owned Space along newer verified links and broadcasts owner-state', () => {
    spaceOwners.set(SPACE, CREATOR.userId);
    const bystander = member('cy');
    adoptSpaceSeed(SPACE, { ownerId: NEXT.userId, ownerChain: CHAIN });
    expect(spaceOwners.get(SPACE)).toBe(NEXT.userId);
    expect(bystander.fake.of('owner-state')).toEqual([{ type: 'owner-state', spaceId: SPACE, ownerId: NEXT.userId, ownerChain: CHAIN }]);
  });

  it('ignores a chain that does not reach from the recorded owner', () => {
    const squatter = testIdentity();
    spaceOwners.set(SPACE, squatter.userId);
    adoptSpaceSeed(SPACE, { ownerId: NEXT.userId, ownerChain: CHAIN });
    expect(spaceOwners.get(SPACE)).toBe(squatter.userId);
  });

  it('changes nothing when the owner part is omitted', () => {
    adoptSpaceSeed(SPACE, {});
    expect(spaceOwners.has(SPACE)).toBe(false);
  });
});

describe('adoptSpaceSeed: the room list', () => {
  const rooms = [{ id: 'den', box: BOX }];

  it('adopts a non-empty list when absent', () => {
    adoptSpaceSeed(SPACE, { rooms });
    expect(spaces.get(SPACE)).toEqual(rooms);
  });

  it('adopts nothing from an empty list', () => {
    adoptSpaceSeed(SPACE, { rooms: [] });
    expect(spaces.has(SPACE)).toBe(false);
  });

  it('keeps a held list', () => {
    spaces.set(SPACE, TEST_ROOMS);
    adoptSpaceSeed(SPACE, { rooms });
    expect(spaces.get(SPACE)).toEqual(TEST_ROOMS);
  });
});

describe('adoptSpaceSeed: the banner and accent', () => {
  it('adopts a non-null box when absent, recorded as set by the caller', () => {
    adoptSpaceSeed(SPACE, { bannerBox: BOX, uiAccentBox: 'accent', setBy: 'user-ada' });
    expect(spaceBanners.get(SPACE)).toEqual({ box: BOX, setBy: 'user-ada' });
    expect(spaceUiAccents.get(SPACE)).toBe('accent');
  });

  it('seeds nothing from a null box', () => {
    adoptSpaceSeed(SPACE, { bannerBox: null, uiAccentBox: null });
    expect(spaceBanners.has(SPACE)).toBe(false);
    expect(spaceUiAccents.has(SPACE)).toBe(false);
  });

  it('keeps a held box', () => {
    spaceBanners.set(SPACE, { box: 'held', setBy: 'user-bo' });
    spaceUiAccents.set(SPACE, 'held');
    adoptSpaceSeed(SPACE, { bannerBox: BOX, uiAccentBox: 'accent' });
    expect(spaceBanners.get(SPACE)).toEqual({ box: 'held', setBy: 'user-bo' });
    expect(spaceUiAccents.get(SPACE)).toBe('held');
  });
});

describe('adoptSpaceSeed: the backup list and name', () => {
  it('adopts the list when absent and broadcasts it only when non-empty', () => {
    const bystander = member('cy');
    adoptSpaceSeed(SPACE, { fallbackUrls: [] });
    expect(spaceFallbacks.get(SPACE)).toEqual([]);
    expect(bystander.fake.has('space-fallbacks-state')).toBe(false);
    resetState();
    const other = member('cy');
    adoptSpaceSeed(SPACE, { fallbackUrls: ['wss://a'] });
    expect(spaceFallbacks.get(SPACE)).toEqual(['wss://a']);
    expect(other.fake.of('space-fallbacks-state')).toEqual([{ type: 'space-fallbacks-state', spaceId: SPACE, urls: ['wss://a'] }]);
  });

  it('fills an empty held list with a non-empty seed', () => {
    spaceFallbacks.set(SPACE, []);
    adoptSpaceSeed(SPACE, { fallbackUrls: ['wss://a'] });
    expect(spaceFallbacks.get(SPACE)).toEqual(['wss://a']);
  });

  it('keeps a held non-empty list', () => {
    spaceFallbacks.set(SPACE, ['wss://held']);
    adoptSpaceSeed(SPACE, { fallbackUrls: ['wss://a'] });
    expect(spaceFallbacks.get(SPACE)).toEqual(['wss://held']);
  });

  it('does nothing for an omitted list', () => {
    adoptSpaceSeed(SPACE, {});
    expect(spaceFallbacks.has(SPACE)).toBe(false);
  });

  it('adopts the name and broadcasts it when absent, and keeps a held one', () => {
    const bystander = member('cy');
    adoptSpaceSeed(SPACE, { spaceNameBox: BOX });
    expect(spaceNames.get(SPACE)).toBe(BOX);
    expect(bystander.fake.of('space-renamed')).toEqual([{ type: 'space-renamed', spaceId: SPACE, box: BOX }]);
    adoptSpaceSeed(SPACE, { spaceNameBox: 'other' });
    expect(spaceNames.get(SPACE)).toBe(BOX);
  });
});
