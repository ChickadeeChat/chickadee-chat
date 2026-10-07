// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Room, SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let patchSpace: typeof import('./spaceRecord').patchSpace;
let parseInviteCode: typeof import('./spaceRecord').parseInviteCode;
let spaceKeyFromCode: typeof import('./spaceRecord').spaceKeyFromCode;
let inviteCode: typeof import('./spaceRecord').inviteCode;
let importSpaces: typeof import('./spaceRecord').importSpaces;
let ensureSpaceIdentityToken: typeof import('./spaceRecord').ensureSpaceIdentityToken;
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings } as unknown as typeof window.chickadee;
  ({ patchSpace, importSpaces, ensureSpaceIdentityToken, parseInviteCode, spaceKeyFromCode, inviteCode } = await import('./spaceRecord'));
  ({ readSetting, writeSetting } = await import('./settings'));
});

const ROOMS: Room[] = [
  { id: 'general', label: 'General', icon: 'hash' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
];
const OTHER: SpaceInfo = { id: 'space-2', name: 'Attic', rooms: [] };
const BANNER = 'data:image/webp;base64,AAA';

const stored = (id = 'space-1'): SpaceInfo => readSetting('spaces').find((s) => s.id === id)!;

beforeEach(() => {
  writeSetting('spaces', [{ id: 'space-1', name: 'Lounge', rooms: ROOMS }, OTHER]);
  saveSettings.mockClear();
});

describe('patchSpace', () => {
  /**
   * A fresh-join welcome delivers a rename beside an owner, a banner and a UI
   * accent. A patcher that wrote a stale copy of the array once dropped
   * whichever of those came before it, on disk as well as on screen.
   */
  it('composes: each patch reads the record as the last one left it', () => {
    patchSpace('space-1', { ownerId: 'u-owner' });
    patchSpace('space-1', { bannerDataUrl: BANNER });
    patchSpace('space-1', { uiAccentColor: '#ff6700' });
    patchSpace('space-1', { name: 'Renamed' });

    expect(stored()).toEqual({
      id: 'space-1',
      name: 'Renamed',
      rooms: ROOMS,
      ownerId: 'u-owner',
      bannerDataUrl: BANNER,
      uiAccentColor: '#ff6700',
    });
  });

  it('leaves the fields it does not name, and every other Space, as they are', () => {
    patchSpace('space-1', { bannerDataUrl: BANNER });

    expect(stored().rooms).toBe(ROOMS);
    expect(stored('space-2')).toBe(OTHER);
  });

  it('saves nothing when every field already holds its value', () => {
    patchSpace('space-1', { bannerDataUrl: BANNER });
    saveSettings.mockClear();
    const before = readSetting('spaces');

    patchSpace('space-1', { bannerDataUrl: BANNER, rooms: ROOMS.map((r) => ({ ...r })), pending: undefined });

    expect(saveSettings).not.toHaveBeenCalled();
    expect(readSetting('spaces')).toBe(before);
  });

  it('removes a field patched to undefined rather than storing undefined', () => {
    patchSpace('space-1', { pending: ['name'] });
    expect(stored().pending).toEqual(['name']);

    patchSpace('space-1', { pending: undefined });
    expect(stored()).not.toHaveProperty('pending');
  });

  it('writes nothing for a Space the record does not hold', () => {
    patchSpace('nowhere', { name: 'Den' });
    expect(saveSettings).not.toHaveBeenCalled();
  });
});

describe('importSpaces', () => {
  it('adds the Spaces it does not know and keeps the local record, token included, for the ones it does', () => {
    patchSpace('space-1', { identityToken: 'tok-local' });

    importSpaces([
      { id: 'space-1', name: 'Imported', rooms: [] },
      { id: 'space-3', name: 'Cellar', rooms: [] },
    ]);

    expect(stored()).toMatchObject({ name: 'Lounge', rooms: ROOMS, identityToken: 'tok-local' });
    expect(stored('space-3')).toEqual({ id: 'space-3', name: 'Cellar', rooms: [] });
  });
});

describe('ensureSpaceIdentityToken', () => {
  it('mints once and persists it, so a second call returns the same token', () => {
    const token = ensureSpaceIdentityToken('space-1');

    expect(stored().identityToken).toBe(token);
    expect(ensureSpaceIdentityToken('space-1')).toBe(token);
  });
});

describe('parseInviteCode', () => {
  const KEY = 'k'.repeat(43);

  it('splits the id from its key at the first #', () => {
    expect(parseInviteCode(`  space-1#${KEY}  `)).toStrictEqual({ spaceId: 'space-1', spaceKey: KEY });
  });

  it('takes a bare id as a code with no key', () => {
    expect(parseInviteCode(' space-1 ')).toStrictEqual({ spaceId: 'space-1' });
  });

  it('keeps the id but drops a key that is not one', () => {
    expect(parseInviteCode('space-1#short')).toStrictEqual({ spaceId: 'space-1' });
    expect(parseInviteCode(`space-1#${KEY}#more`)).toStrictEqual({ spaceId: 'space-1' });
    expect(parseInviteCode('space-1#')).toStrictEqual({ spaceId: 'space-1' });
  });
});

describe('spaceKeyFromCode', () => {
  const KEY = 'k'.repeat(43);

  it('takes the key of a code for this Space', () => {
    expect(spaceKeyFromCode(` space-1#${KEY} `, 'space-1')).toStrictEqual({ spaceKey: KEY });
  });

  it('refuses a code for another Space, and one without a key', () => {
    expect(spaceKeyFromCode(`space-2#${KEY}`, 'space-1')).toHaveProperty('error');
    expect(spaceKeyFromCode('space-1', 'space-1')).toHaveProperty('error');
  });
});

describe('inviteCode', () => {
  it('mints the key of a keyless Space for its owner', () => {
    writeSetting('spaces', readSetting('spaces').map((sp) => (sp.id === 'space-1' ? { ...sp, ownerId: 'u-owner' } : sp)));
    const [id, key] = inviteCode(stored(), 'u-owner').split('#');
    expect(id).toBe('space-1');
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('persists what it minted, so the next copy is the same code', () => {
    writeSetting('spaces', readSetting('spaces').map((sp) => (sp.id === 'space-1' ? { ...sp, ownerId: 'u-owner' } : sp)));
    const first = inviteCode(stored(), 'u-owner');
    expect(stored().spaceKey).toBe(first.split('#')[1]);
    expect(inviteCode(stored(), 'u-owner')).toBe(first);
  });

  it('gives a member without the key the bare id, and writes nothing', () => {
    writeSetting('spaces', readSetting('spaces').map((sp) => (sp.id === 'space-1' ? { ...sp, ownerId: 'u-owner' } : sp)));
    saveSettings.mockClear();
    expect(inviteCode(stored(), 'u-member')).toBe('space-1');
    expect(inviteCode(stored(), '')).toBe('space-1');
    expect(stored()).not.toHaveProperty('spaceKey');
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('reuses a key the Space holds, for a member as for the owner', () => {
    const key = 'k'.repeat(43);
    writeSetting('spaces', readSetting('spaces').map((sp) => (sp.id === 'space-1' ? { ...sp, ownerId: 'u-owner', spaceKey: key } : sp)));
    expect(inviteCode(stored(), 'u-owner')).toBe(`space-1#${key}`);
    expect(inviteCode(stored(), 'u-member')).toBe(`space-1#${key}`);
  });
});
