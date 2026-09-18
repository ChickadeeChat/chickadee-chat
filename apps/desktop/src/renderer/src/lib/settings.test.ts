// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { readSettingsBackup, resetSettingsPatch, SETTINGS_BACKUP_KIND } from '@chickadee/shared';

// The store reads window.chickadee at module load, so stub the bridge (the real
// production path — jsdom's localStorage is unusable here anyway) BEFORE the
// dynamic import. The bridge snapshot deliberately omits most keys to exercise
// the schema-default fallbacks (there are no read-time migrations).
let store: typeof import('./settings').store;
let readSetting: typeof import('./settings').readSetting;
let writeSetting: typeof import('./settings').writeSetting;
let writeSettings: typeof import('./settings').writeSettings;
let subscribeSetting: typeof import('./settings').subscribeSetting;
let onSettingChange: typeof import('./settings').onSettingChange;
const saveSettings = vi.fn();
const clearChatHistory = vi.fn();

beforeAll(async () => {
  window.chickadee = {
    settings: { userId: 'u-test', inputMode: 'ptt', micVolume: 1.5 },
    saveSettings,
    chatHistory: { clear: clearChatHistory },
  } as unknown as typeof window.chickadee;
  ({ store, readSetting, writeSetting, writeSettings, subscribeSetting, onSettingChange } = await import('./settings'));
});

describe('settings store (bridge path)', () => {
  it('falls back to schema defaults for keys missing from an old settings file', () => {
    expect(readSetting('sfxVolume')).toBe(0.25);
    expect(readSetting('closeBehavior')).toBe('quit');
    expect(readSetting('uploadBudgetMbps')).toBe(20);
    expect(readSetting('soundboardIconsEnabled')).toBe(true);
    expect(readSetting('soundboardLabelsEnabled')).toBe(true);
    // Off by default: an enum key silently defaulting to 'icon' would change
    // the geometry of every soundboard tile.
    expect(readSetting('soundboardKeybindDisplay')).toBe('off');
    expect(readSetting('chatSpellCheck')).toBe(false);
    // Same fallback, reached through the older store surface.
    expect(store.getActiveSpaceId()).toBeNull();
  });

  it('reads the persisted userId', () => {
    expect(store.getUserId()).toBe('u-test');
  });

  it('returns persisted values as-is (no read-time migration)', () => {
    expect(readSetting('inputMode')).toBe('ptt');
    expect(readSetting('micVolume')).toBe(1.5);
    expect(readSetting('theme')).toBe('dark'); // omitted key → schema default
  });

  it('roundtrips writes through the factory accessors and saves over IPC', () => {
    store.setActiveSpaceId('s-x');
    expect(store.getActiveSpaceId()).toBe('s-x');
    expect(saveSettings).toHaveBeenCalledWith({ activeSpaceId: 's-x' });

    store.setPeerVolume('u1', 1.5);
    expect(store.getPeerVolumes()).toEqual({ u1: 1.5 });
    expect(saveSettings).toHaveBeenCalledWith({ peerVolumes: { u1: 1.5 } });

    store.setPeerScreenVolume('u1', 0.5);
    expect(store.getPeerScreenVolumes()).toEqual({ u1: 0.5 });
    expect(saveSettings).toHaveBeenCalledWith({ peerScreenVolumes: { u1: 0.5 } });

    writeSetting('soundboardKeybindDisplay', 'label');
    expect(readSetting('soundboardKeybindDisplay')).toBe('label');
    expect(saveSettings).toHaveBeenCalledWith({ soundboardKeybindDisplay: 'label' });
  });

  it('stamps the last-known-good endpoint with a time, keyed per space', () => {
    store.setLastGoodSignalingUrl('s1', 'ws://backup:2');
    const pref = store.getLastGoodSignalingUrl('s1');
    expect(pref?.url).toBe('ws://backup:2');
    expect(typeof pref?.at).toBe('number');
    expect(store.getLastGoodSignalingUrl('unknown-space')).toBeUndefined();
  });

  it('derives rooms from the active space', () => {
    store.setSpaces([
      { id: 's1', name: 'S', rooms: [{ id: 'r', label: 'R', icon: 'i' }] },
    ]);
    store.setActiveSpaceId('s1');
    expect(store.getRooms()).toEqual([{ id: 'r', label: 'R', icon: 'i' }]);
    store.setActiveSpaceId(null);
    expect(store.getRooms()).toEqual([]);
  });
});

describe('setting effects', () => {
  it('run once per write that changes the key, whichever surface wrote it', () => {
    writeSetting('chatPanelWidth', 280);
    const seen: number[] = [];
    const off = onSettingChange('chatPanelWidth', (px) => seen.push(px));

    store.setChatPanelWidth(320);
    writeSetting('chatPanelWidth', 320);
    writeSetting('chatPanelWidth', 300);
    off();
    writeSetting('chatPanelWidth', 360);

    expect(seen).toEqual([320, 300]);
  });

  it('run once per changed key of a batch, after every subscriber has seen it', () => {
    writeSettings({ inputDeviceId: '', noiseSuppression: true });
    saveSettings.mockClear();
    const order: string[] = [];
    const unsubscribe = subscribeSetting('noiseSuppression', () => order.push(`notify ${readSetting('noiseSuppression')}`));
    const offDevice = onSettingChange('inputDeviceId', (id) => order.push(`effect ${id}`));
    const offNoise = onSettingChange('noiseSuppression', (on) => order.push(`effect ${on}`));

    writeSettings({ inputDeviceId: 'usb', noiseSuppression: false });
    unsubscribe();
    offDevice();
    offNoise();

    expect(saveSettings).toHaveBeenCalledTimes(1);
    // The later key's subscriber is notified before the earlier key's effect runs.
    expect(order).toEqual(['notify false', 'effect usb', 'effect false']);
  });
});

const backup = (settings: object): unknown => ({
  kind: SETTINGS_BACKUP_KIND,
  version: 1,
  exportedAt: '2026-09-18T00:00:00.000Z',
  settings,
});

describe('off also clears', () => {
  it('turning chat history off erases the stored logs, from the toggle and from Import', () => {
    writeSetting('chatHistoryPersist', true);
    clearChatHistory.mockClear();

    writeSetting('chatHistoryPersist', false);
    expect(clearChatHistory).toHaveBeenCalledTimes(1);
    // Reset turns it back on, which leaves nothing to erase.
    writeSettings(resetSettingsPatch());
    expect(clearChatHistory).toHaveBeenCalledTimes(1);
    writeSettings(readSettingsBackup(backup({ chatHistoryPersist: false }))!);
    expect(clearChatHistory).toHaveBeenCalledTimes(2);
  });

  it('turning window memory off forgets the saved geometry, from the toggle and from Import', () => {
    const remembered = {
      windowBounds: { x: 10, y: 20, width: 800, height: 600 },
      windowMaximized: true,
      windowLayouts: { desk: { bounds: { x: 0, y: 0, width: 1200, height: 800 }, maximized: false } },
    };
    const forgotten = { windowBounds: null, windowMaximized: false, windowLayouts: {} };

    writeSettings({ rememberWindowBounds: true, ...remembered });
    writeSetting('rememberWindowBounds', false);
    expect(readSetting('windowBounds')).toBeNull();
    expect(saveSettings).toHaveBeenLastCalledWith(forgotten);

    writeSettings({ rememberWindowBounds: true, ...remembered });
    writeSettings(readSettingsBackup(backup({ rememberWindowBounds: false }))!);
    expect(readSetting('windowLayouts')).toEqual({});
    expect(saveSettings).toHaveBeenLastCalledWith(forgotten);
  });

  it('turning recent statuses off forgets the stored list, even one the same Import carries', () => {
    const brb = { emoji: '', text: 'brb' };
    writeSettings({ rememberRecentStatuses: true, recentCustomStatuses: [brb] });
    writeSetting('rememberRecentStatuses', false);
    expect(readSetting('recentCustomStatuses')).toEqual([]);

    writeSettings({ rememberRecentStatuses: true, recentCustomStatuses: [brb] });
    writeSettings(readSettingsBackup(backup({ rememberRecentStatuses: false, recentCustomStatuses: [brb] }))!);
    expect(readSetting('recentCustomStatuses')).toEqual([]);
  });
});
