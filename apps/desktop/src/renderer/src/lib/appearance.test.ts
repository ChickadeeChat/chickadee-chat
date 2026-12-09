// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import { DEFAULT_UI_ACCENT, resolveOnAccent } from './userColors';

// The store reads window.chickadee at module load, and appearance applies at
// import, so the bridge is stubbed before both dynamic imports.
const SPACE: SpaceInfo = { id: 'space-1', name: 'Lounge', rooms: [], uiAccentColor: '#2244cc' };
const setZoomFactor = vi.fn();
let writeSetting: typeof import('./settings').writeSetting;
let writeSettings: typeof import('./settings').writeSettings;

const root = document.documentElement;
const prop = (name: string): string => root.style.getPropertyValue(name);

beforeAll(async () => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  window.chickadee = {
    settings: { userId: 'me', spaces: [SPACE], activeSpaceId: SPACE.id },
    saveSettings: vi.fn(),
    setZoomFactor,
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  ({ writeSetting, writeSettings } = await import('./settings'));
  await import('./appearance');
});

describe('appearance', () => {
  it('applies the theme, now and on change', () => {
    expect(root.getAttribute('data-theme')).toBe('dark');
    writeSetting('theme', 'light');
    expect(root.getAttribute('data-theme')).toBe('light');
  });

  it('leaves the accent variables unset at the default and sets them otherwise', () => {
    writeSettings({ useSpaceUiAccentColor: false, uiAccentColor: '' });
    expect(prop('--orange')).toBe('');
    expect(prop('--on-accent')).toBe('');

    writeSetting('uiAccentColor', '#112233');
    expect(prop('--orange')).toBe('#112233');
    expect(prop('--on-accent')).toBe(resolveOnAccent('#112233'));
    expect(prop('--accent-ink')).toBe('');

    writeSetting('uiAccentColor', DEFAULT_UI_ACCENT);
    expect(prop('--orange')).toBe('');
  });

  it("follows the Space's accent only with the switch on", () => {
    writeSettings({ uiAccentColor: '#112233', useSpaceUiAccentColor: false });
    expect(prop('--orange')).toBe('#112233');

    writeSetting('useSpaceUiAccentColor', true);
    expect(prop('--orange')).toBe('#2244cc');
  });

  it('resolves the motion preference', () => {
    writeSetting('motionPreference', 'reduced');
    expect(root.getAttribute('data-motion')).toBe('reduced');
    writeSetting('motionPreference', 'full');
    expect(root.getAttribute('data-motion')).toBe('full');
  });

  it('hands the UI scale to the zoom bridge', () => {
    writeSetting('uiScale', 1.2);
    expect(setZoomFactor).toHaveBeenLastCalledWith(1.2);
  });
});
