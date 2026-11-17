import {
  buildIdentityBackup,
  buildSettingsBackup,
  isNewerBackup,
  readIdentityBackup,
  readSettingsBackup,
  type IdentityBackup,
  type PersistedSettings,
} from '@chickadee/shared';
import { isIdentityPair } from './identity';
import { DEFAULTS, readSetting, store, writeSettings } from './settings';
import { importSpaces, ownsSpace } from './spaceRecord';

/**
 * The backup file's text, from the live store; `identity` adds who this PC is,
 * for Move to another PC. The renderer serialises: it holds the live cache and
 * the export policy, so main only ever sees opaque JSON.
 */
export function exportSettings(identity = false): string {
  const snapshot = Object.fromEntries(
    (Object.keys(DEFAULTS) as (keyof PersistedSettings)[]).map((key) => [key, readSetting(key)]),
  ) as unknown as PersistedSettings;
  return JSON.stringify(identity ? buildIdentityBackup(snapshot) : buildSettingsBackup(snapshot), null, 2);
}

/** Restores a backup file's text, and returns whether it did and what to tell the user. */
export function importSettings(text: string): { ok: boolean; text: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, text: 'That file is not valid JSON.' };
  }
  if (isNewerBackup(parsed)) return { ok: false, text: 'That file is from a newer Chickadee. Update to import it.' };
  const restored = readSettingsBackup(parsed);
  if (!restored) return { ok: false, text: 'That file is not a Chickadee settings backup.' };
  const { spaces, ...rest } = restored;
  // Through the store, like Reset, so subscribers update live and setting effects run.
  writeSettings(rest);
  // Merged, never written over: the local record is fresher.
  if (spaces) importSpaces(spaces);
  return { ok: true, text: `Imported ${Object.keys(restored).length} settings.` };
}

/** The identity a move file would give this PC, or null for any file that leaves it who it is, or whose key does not sign as its userId. */
export async function identityIn(text: string): Promise<IdentityBackup | null> {
  let identity: IdentityBackup | null;
  try {
    identity = readIdentityBackup(JSON.parse(text));
  } catch {
    return null;
  }
  if (!identity || identity.userId === store.getUserId()) return null;
  return (await isIdentityPair(identity.userId, identity.key)) ? identity : null;
}

/** The Spaces this PC owns, which taking another identity gives up. */
export function ownedSpaceNames(): string[] {
  return readSetting('spaces').filter(ownsSpace).map((sp) => sp.name);
}

/** Makes this PC the one in a move file. The caller restarts the app, which still holds the old identity in memory. */
export function adoptIdentity({ userId, key, hostTls }: IdentityBackup): void {
  writeSettings({ userId, identitySeed: key, ...(hostTls ? { hostTls } : {}) });
}
