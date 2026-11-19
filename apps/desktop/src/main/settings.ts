import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { app, dialog } from 'electron';
import {
  MAX_SPACE_FALLBACKS,
  defaultSettings,
  normalizeEndpoint,
  resolveEndpoints,
  sameShape,
  type PersistedSettings,
  type SpaceInfo,
} from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { buildConfig } from './config';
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

  // Keys no longer in defaultSettings() are dropped, or a retired setting would be re-saved forever;
  // a value saved under a setting's older type, or an option since removed, reads as the default.
  const defaults = defaultSettings();
  const known = Object.entries(loaded.value ?? {}).flatMap(([k, v]): [string, unknown][] => {
    if (!(k in defaults)) return [];
    const fallback: unknown = defaults[k as keyof PersistedSettings];
    const kept = fallback === null ? v : sameShape(v, fallback, k as keyof PersistedSettings);
    return kept === undefined ? [] : [[k, kept]];
  });
  currentSettings = { ...defaults, ...(Object.fromEntries(known) as Partial<PersistedSettings>) };

  // A missing or broken pair starts a new identity: nothing else could sign as the old userId.
  if (!isIdentityPair(currentSettings.userId, currentSettings.identitySeed)) saveSettings(mintIdentity());
  // Checked like the identity: a certificate that does not match its key or fingerprint would serve no hosted address.
  if (!isHostTls(currentSettings.hostTls)) saveSettings({ hostTls: mintHostTls() });
  const { signalingUrl, fallbackSignalingUrls } = buildConfig();
  const pinned = pinToDefault(currentSettings.spaces, signalingUrl, fallbackSignalingUrls);
  if (pinned) saveSettings({ spaces: pinned });
}

/**
 * Pins each Space on this build's default server to the walk it takes today, so its invite code names those servers
 * before a build ships without a default. Delete with the build default, in the release after the one that adds it.
 */
export function pinToDefault(spaces: readonly SpaceInfo[], defaultUrl: string, defaultFallbackUrls: readonly string[]): SpaceInfo[] | null {
  let changed = false;
  const next = spaces.map((space) => {
    if (space.hosted || normalizeEndpoint(space.customSignalingUrl ?? '')) return space;
    const [pin, ...backups] = resolveEndpoints({ defaultUrl, fallbackUrls: space.fallbackSignalingUrls, defaultFallbackUrls });
    if (!pin) return space;
    changed = true;
    return { ...space, customSignalingUrl: pin, fallbackSignalingUrls: backups.slice(0, MAX_SPACE_FALLBACKS) };
  });
  return changed ? next : null;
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

export function saveSettings(partial: Partial<PersistedSettings>): void {
  currentSettings = { ...currentSettings, ...partial };
  if (writable) flushTimer ??= setTimeout(flushSettings, FLUSH_WINDOW_MS);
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
