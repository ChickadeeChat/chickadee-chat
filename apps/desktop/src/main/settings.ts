import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { app, dialog } from 'electron';
import type { BrowserWindow } from 'electron';
import { defaultSettings, migrateLegacySettings, type PersistedSettings } from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { handleInvoke } from './ipcHandle';

let currentSettings: PersistedSettings = defaultSettings();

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
  const storedObj = rawStored as Record<string, unknown>;

  // The RAW object is passed alongside the merged one: a renamed or split key can
  // only be honoured by looking at which keys the file actually had, which this
  // merge erases.
  currentSettings = migrateLegacySettings(storedObj, {
    ...defaultSettings(),
    ...(storedObj as Partial<PersistedSettings>),
  });

  if (!currentSettings.userId) {
    currentSettings.userId = randomUUID();
    persistSettings();
  }
}

export function persistSettings(): void {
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
  persistSettings();
}

let mainWindow: BrowserWindow | null = null;

export function setSettingsMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

/**
 * The dialog + file halves of a settings backup. The RENDERER serialises and
 * parses — it holds the live cache and the export policy — so main is a dumb
 * pair of pickers that never interprets the bytes.
 */
export function configureSettingsIo(): void {
  handleInvoke('chickadee:export-settings', async (_e, json: string): Promise<string | null> => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      defaultPath: join(app.getPath('downloads'), 'chickadee-settings.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePath) return null;
    atomicWriteFileSync(filePath, json);
    return filePath;
  });
  handleInvoke('chickadee:import-settings', async (): Promise<string | null> => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (canceled || !filePaths[0]) return null;
    return readFileSync(filePaths[0], 'utf8');
  });
}
