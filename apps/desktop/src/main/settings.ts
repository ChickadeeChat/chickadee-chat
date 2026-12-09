import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { app, dialog } from 'electron';
import { defaultSettings, sameShape, type PersistedSettings } from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { isIdentityPair, mintIdentity } from './identityLogic';
import { isHostTls, mintHostTls } from './hostTlsLogic';
import { handleInvoke } from './ipcHandle';
import { loadJsonStore } from './jsonStore';
import { getMainWindow, oneDialogAtATime } from './mainWindow';

let currentSettings: PersistedSettings = defaultSettings();
let writable = true;
// Armed while memory holds a save the disk has not seen. One write per window,
// not per save: a slider saves every step, and a write re-serializes the whole
// file, Space banners included.
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const FLUSH_WINDOW_MS = 1000;

/**
 * The keys of `raw` a setting still has, each of its default's shape: applied to the file at load and to every save the
 * renderer sends. Keys no longer in defaultSettings() are dropped, or a retired setting would be re-saved forever; a
 * value saved under a setting's older type, or an option since removed, reads as the default.
 */
export function knownSettings(raw: unknown): Partial<PersistedSettings> {
  const defaults = defaultSettings();
  const known = Object.entries(raw && typeof raw === 'object' ? raw : {}).flatMap(([k, v]): [string, unknown][] => {
    if (!(k in defaults)) return [];
    const fallback: unknown = defaults[k as keyof PersistedSettings];
    const kept = fallback === null ? v : sameShape(v, fallback, k as keyof PersistedSettings);
    return kept === undefined ? [] : [[k, kept]];
  });
  return Object.fromEntries(known) as Partial<PersistedSettings>;
}

export function getSettings(): PersistedSettings {
  return currentSettings;
}

export function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

export function loadSettings(): void {
  const loaded = loadJsonStore(
    settingsPath(),
    'settings',
    (raw) => (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null),
    app.getVersion(),
  );
  writable = loaded.writable;
  currentSettings = { ...defaultSettings(), ...knownSettings(loaded.value) };

  // A missing or broken pair starts a new identity: nothing else could sign as the old userId.
  if (!isIdentityPair(currentSettings.userId, currentSettings.identitySeed)) saveSettings(mintIdentity());
  // Checked like the identity: a certificate that does not match its key or fingerprint would serve no hosted address.
  if (!isHostTls(currentSettings.hostTls)) saveSettings({ hostTls: mintHostTls() });
}

/** Writes what the disk has not seen yet; synchronous, so `will-quit` can call it. */
export function flushSettings(): void {
  if (!flushTimer) return;
  clearTimeout(flushTimer);
  flushTimer = null;
  try {
    atomicWriteFileSync(settingsPath(), JSON.stringify({ ...currentSettings, writtenBy: app.getVersion() }, null, 2));
  } catch (err) {
    console.error('failed to write settings.json', err);
  }
}

const effects: { keys: readonly (keyof PersistedSettings)[]; effect: () => void }[] = [];

/** A setting effect, run by every save that carries one of `keys`, main's own saves included. */
export function onSettingChange(keys: readonly (keyof PersistedSettings)[], effect: () => void): () => void {
  const entry = { keys, effect };
  effects.push(entry);
  return () => {
    const at = effects.indexOf(entry);
    if (at >= 0) effects.splice(at, 1);
  };
}

export function saveSettings(partial: Partial<PersistedSettings>): void {
  currentSettings = { ...currentSettings, ...partial };
  if (writable) flushTimer ??= setTimeout(flushSettings, FLUSH_WINDOW_MS);
  for (const { keys, effect } of [...effects]) {
    if (!keys.some((key) => key in partial)) continue;
    try {
      effect();
    } catch (err) {
      console.error('setting effect failed', err);
    }
  }
}

/**
 * The dialog + file halves of a settings backup. The RENDERER serialises and
 * parses, it holds the live cache and the export policy, so main is a dumb
 * pair of pickers that never interprets the bytes.
 */
export function configureSettingsIo(): void {
  handleInvoke('chickadee:export-settings', async (_e, json: string, identity: boolean): Promise<string | null> => {
    const win = getMainWindow();
    if (!win) return null;
    const { canceled, filePath } = await oneDialogAtATime(() => dialog.showSaveDialog(win, {
      defaultPath: join(app.getPath('downloads'), identity ? 'chickadee-identity.json' : 'chickadee-settings.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    }));
    if (canceled || !filePath) return null;
    atomicWriteFileSync(filePath, json);
    return filePath;
  });
  handleInvoke('chickadee:import-settings', async (): Promise<string | null> => {
    const win = getMainWindow();
    if (!win) return null;
    const { canceled, filePaths } = await oneDialogAtATime(() => dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    }));
    if (canceled || !filePaths[0]) return null;
    return readFileSync(filePaths[0], 'utf8');
  });
}
