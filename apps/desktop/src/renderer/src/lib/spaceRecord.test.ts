// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Room, SpaceInfo } from '@chickadee/shared';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import (jsdom's localStorage is unusable here).
let patchSpace: typeof import('./spaceRecord').patchSpace;
let importSpaces: typeof import('./spaceRecord').importSpaces;
let ensureSpaceIdentityToken: typeof import('./spaceRecord').ensureSpaceIdentityToken;
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;
const saveSettings = vi.fn();

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings } as unknown as typeof window.chickadee;
  ({ patchSpace, importSpaces, ensureSpaceIdentityToken } = await import('./spaceRecord'));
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

    patchSpace('space-1', { bannerDataUrl: BANNER, rooms: ROOMS.map((r) => ({ ...r })), pendingName: undefined });

    expect(saveSettings).not.toHaveBeenCalled();
    expect(readSetting('spaces')).toBe(before);
  });

  it('removes a field patched to undefined rather than storing undefined', () => {
    patchSpace('space-1', { pendingName: 'Attic' });
    expect(stored().pendingName).toBe('Attic');

    patchSpace('space-1', { pendingName: undefined });
    expect(stored()).not.toHaveProperty('pendingName');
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
