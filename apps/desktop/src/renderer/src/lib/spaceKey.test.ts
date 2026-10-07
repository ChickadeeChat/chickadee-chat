// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSpaceKey } from './chatCrypto';
import { readToasts, resetToasts } from './toasts';

// The settings store reads window.chickadee at module load, so the bridge is
// stubbed before the dynamic import.
let enterInviteCode: typeof import('./spaceKey').enterInviteCode;
let readSetting: typeof import('./settings').readSetting;
let writeSettings: typeof import('./settings').writeSettings;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  ({ enterInviteCode } = await import('./spaceKey'));
  ({ readSetting, writeSettings } = await import('./settings'));
});

beforeEach(() => {
  writeSettings({ activeSpaceId: 'space-1', spaces: [{ id: 'space-1', name: 'Lounge', rooms: [] }] });
  resetToasts();
});

describe('enterInviteCode', () => {
  it("refuses another Space's code with a toast and adopts nothing", async () => {
    expect(await enterInviteCode(`space-2#${newSpaceKey()}`)).toBe(false);
    expect(readToasts()).toHaveLength(1);
    expect(readSetting('spaces')[0]!.spaceKey).toBeUndefined();
  });

  it('refuses a code with no key in it, with a toast', async () => {
    expect(await enterInviteCode('space-1')).toBe(false);
    expect(readToasts()).toHaveLength(1);
  });

  it('does nothing with no active Space', async () => {
    writeSettings({ activeSpaceId: null });
    expect(await enterInviteCode(`space-1#${newSpaceKey()}`)).toBe(false);
    expect(readToasts()).toEqual([]);
  });
});
