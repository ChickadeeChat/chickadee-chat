import { buildSettingsBackup, readSettingsBackup, type PersistedSettings } from '@chickadee/shared';
import { DEFAULTS, readSetting, writeSettings } from './settings';
import { importSpaces } from './spaceRecord';

/**
 * The backup file's text, from the live store. The renderer serialises: it holds
 * the live cache and the export policy, so main only ever sees opaque JSON.
 */
export function exportSettings(): string {
  const snapshot = Object.fromEntries(
    (Object.keys(DEFAULTS) as (keyof PersistedSettings)[]).map((key) => [key, readSetting(key)]),
  ) as unknown as PersistedSettings;
  return JSON.stringify(buildSettingsBackup(snapshot), null, 2);
}

/** Restores a backup file's text, and returns what to tell the user. */
export function importSettings(text: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return 'That file is not valid JSON.';
  }
  const restored = readSettingsBackup(parsed);
  if (!restored) return 'That file is not a Chickadee settings backup.';
  const { spaces, ...rest } = restored;
  // Through the store, like Reset, so subscribers update live and setting effects run.
  writeSettings(rest);
  // Merged, never written over: a replaced record loses its identityToken, and
  // the server's binding then refuses the user their own Space.
  if (spaces) importSpaces(spaces);
  return `Imported ${Object.keys(restored).length} settings.`;
}
