import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { app, dialog } from 'electron';
import { defaultSettings, sameShape, type PersistedSettings } from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { handleInvoke } from './ipcHandle';
import { getMainWindow, oneDialogAtATime } from './mainWindow';

let currentSettings: PersistedSettings = defaultSettings();
// Armed while memory holds a save the disk has not seen. One write per window,
// not per save: a slider saves every step, and a write re-serializes the whole
// file, Space banners included.
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const FLUSH_WINDOW_MS = 1000;

export function getSettings(): PersistedSettings {
  return currentSettings;
}

export function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json');
}

export function loadSettings(): void {
  let rawStored: unknown = {};
  try {
    const path = settingsPath();
    if (existsSync(path)) rawStored = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.error('failed to read settings.json', err);
  }

  if (typeof rawStored !== 'object' || rawStored === null) rawStored = {};

  // Keys no longer in defaultSettings() are dropped, or a retired setting would be re-saved forever;
  // a value saved under a setting's older type, or an option since removed, reads as the default.
  const defaults = defaultSettings();
  const known = Object.entries(rawStored as object).flatMap(([k, v]): [string, unknown][] => {
    if (!(k in defaults)) return [];
    const fallback: unknown = defaults[k as keyof PersistedSettings];
    const kept = fallback === null ? v : sameShape(v, fallback, k as keyof PersistedSettings);
    return kept === undefined ? [] : [[k, kept]];
  });
  currentSettings = { ...defaults, ...(Object.fromEntries(known) as Partial<PersistedSettings>) };

  if (!currentSettings.userId) saveSettings({ userId: randomUUID() });
}

/** Writes what the disk has not seen yet; synchronous, so `will-quit` can call it. */
export function flushSettings(): void {
  if (!flushTimer) return;
  clearTimeout(flushTimer);
  flushTimer = null;
  try {
    // loadSettings() falls back to defaultSettings() for anything it can't parse,
    // so a torn write here would silently reset EVERY setting.
    atomicWriteFileSync(settingsPath(), JSON.stringify(currentSettings, null, 2));
  } catch (err) {
    console.error('failed to write settings.json', err);
  }
}

export function saveSettings(partial: Partial<PersistedSettings>): void {
  currentSettings = { ...currentSettings, ...partial };
  flushTimer ??= setTimeout(flushSettings, FLUSH_WINDOW_MS);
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
