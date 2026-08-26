import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { app } from 'electron';
import { defaultSettings, migrateLegacySettings, type PersistedSettings } from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';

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
