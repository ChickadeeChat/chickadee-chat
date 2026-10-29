import {
  buildIdentityBackup,
  buildSettingsBackup,
  readIdentityBackup,
  readSettingsBackup,
  type IdentityBackup,
  type PersistedSettings,
} from '@chickadee/shared';
import { DEFAULTS, readSetting, store, writeSettings } from './settings';
import { importSpaces, ownsSpace, patchSpace } from './spaceRecord';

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

/** The identity a move file would give this PC, or null for any file that leaves it who it is. */
export function identityIn(text: string): IdentityBackup | null {
  try {
    const identity = readIdentityBackup(JSON.parse(text));
    return identity && identity.userId !== store.getUserId() ? identity : null;
  } catch {
    return null;
  }
}

/** The Spaces this PC owns, which taking another identity gives up. */
export function ownedSpaceNames(): string[] {
  return readSetting('spaces').filter(ownsSpace).map((sp) => sp.name);
}

/**
 * Makes this PC the one in a move file. Its token wins for every Space it names,
 * since that is the one the server bound; a Space not added here yet keeps it
 * for when it is. The caller restarts the app, which still holds the old userId
 * in memory.
 */
export function adoptIdentity({ userId, tokens }: IdentityBackup): void {
  const known = new Set(readSetting('spaces').map((sp) => sp.id));
  const removed = { ...readSetting('removedSpaceIdentityTokens') };
  for (const [spaceId, token] of Object.entries(tokens)) {
    if (known.has(spaceId)) patchSpace(spaceId, { identityToken: token });
    else removed[spaceId] = token;
  }
  writeSettings({ userId, removedSpaceIdentityTokens: removed });
}
