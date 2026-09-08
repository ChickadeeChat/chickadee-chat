import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog } from 'electron';
import type { BrowserWindow } from 'electron';
import {
  MAX_LOCAL_SOUNDBOARD_CLIPS,
  UNGROUPED_GROUP_ID,
  defaultSharedForGroup,
  remainingActiveSlots,
  sanitizeContentHash,
  type SoundboardGroup,
  type SoundboardLibraryClip,
  type SoundboardStorageStats,
} from '@chickadee/shared';
import { atomicWriteFileSync } from './atomicWrite';
import { sha256Hex } from './soundboardHash';
import {
  CACHE_EXT,
  SUPPORTED_AUDIO_EXTENSIONS,
  addManifestClip,
  createGroup,
  deleteGroup,
  deriveClipName,
  defaultGroups,
  legacySharedGroupIds,
  makeRoomForGroup,
  moveClipToGroup,
  normalizeGroupEntry,
  normalizeManifestEntry,
  readManifestGroups,
  reconcileOrphanGroups,
  renameGroup,
  reorderGroup,
  renameClip,
  setGroupShared,
  setClipColor,
  setClipIcon,
  setClipShared,
} from './soundboardLibraryLogic';
import { transcodeClip } from './soundboardTranscode';
import {
  abortCacheWrite,
  beginCacheWrite,
  cacheDir,
  cachePath,
  cacheHasMany,
  clearSyncedCache,
  configureSoundboardCache,
  destroyCacheWrites,
  endCacheWrite,
  readCachedClip,
  removeCachedClip,
  storageStats,
  sweepCache,
  writeCacheChunk,
} from './soundboardCache';
import { handleInvoke } from './ipcHandle';

/**
 * A content-addressed cache shared by local ingest AND P2P-synced clips, plus
 * the manifest of "my own" clips. All filesystem and process work lives here;
 * the sandboxed renderer only ever sees opaque hashes and clip metadata over
 * IPC, mirroring main/fileTransfer.ts's split. Pure decisions live in
 * soundboardLibraryLogic.ts so they are testable without Electron.
 */

function manifestPath(): string {
  return join(app.getPath('userData'), 'soundboard-manifest.json');
}

interface SoundboardManifestFile {
  clips: SoundboardLibraryClip[];
  groups: SoundboardGroup[];
}

let manifest: SoundboardLibraryClip[] = [];
let groups: SoundboardGroup[] = [];

/**
 * Writes back on LOAD when the file isn't already in the shape persistManifest
 * produces. That is what retires the pre-rename readers this loader still
 * needs: they are otherwise self-erasing only on the next library EDIT, so a
 * user who never touches their soundboard would carry a pre-0.6.5 manifest
 * indefinitely and lose the whole library the day those readers are deleted.
 * Comparing the serialized round-trip rather than probing per field covers
 * every normalization at once, and settles to a no-op after the first launch.
 */
function loadManifest(): void {
  try {
    const raw = readFileSync(manifestPath(), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    const p = parsed as Partial<SoundboardManifestFile> | null;
    // Either key — see readManifestGroups. The write-back below settles the shape.
    const rawGroups = readManifestGroups(p);
    // An old bare-array (pre-group) manifest fails this guard and loads empty
    // — the intended drop-on-load behaviour, no migration.
    if (!p || typeof p !== 'object' || Array.isArray(p) || !Array.isArray(p.clips) || !rawGroups) {
      manifest = [];
      groups = defaultGroups();
      return;
    }
    // Read off the RAW groups first: normalizeGroupEntry drops the
    // pre-per-clip `shared` field, and a clip written before that field moved
    // has nothing else to inherit its state from.
    const legacyShared = legacySharedGroupIds(rawGroups);
    const parsedGroups = rawGroups
      .map(normalizeGroupEntry)
      .filter((c): c is SoundboardGroup => c !== null);
    const loadedClips = p.clips
      .map((c) => normalizeManifestEntry(c, legacyShared))
      .filter((e): e is SoundboardLibraryClip => e !== null);
    // Zero groups is LEGAL — the user may delete them all — but only
    // alongside zero clips, since a clip has to live in one. A manifest that
    // still lists clips with no group left is corrupt, not deliberate, so it
    // gets the default back for reconcileOrphanGroups to land them on.
    // Seeding unconditionally is what would resurrect a deleted group.
    const loadedGroups =
      parsedGroups.length === 0 && loadedClips.length > 0 ? defaultGroups() : parsedGroups;
    groups = loadedGroups;
    manifest = reconcileOrphanGroups(loadedClips, loadedGroups);
    if (serializeManifest() !== raw) persistManifest();
  } catch {
    manifest = [];
    groups = defaultGroups();
  }
}

function serializeManifest(): string {
  const file: SoundboardManifestFile = { clips: manifest, groups };
  return JSON.stringify(file);
}

function persistManifest(): void {
  try {
    // loadManifest() resets to an empty library on any parse failure, so a torn
    // write would orphan every cached clip, not merely lose this change.
    atomicWriteFileSync(manifestPath(), serializeManifest());
  } catch {
    // Best-effort: a failed write only loses this change, not the live list.
  }
}

let mainWindow: BrowserWindow | null = null;

export function setSoundboardMainWindow(w: BrowserWindow | null): void {
  mainWindow = w;
}

function pushToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function pushManifestChanged(): void {
  // Both arrays together, so the renderer's state is never one tick out of sync
  // — the cap math reads clips and groups as a pair.
  pushToRenderer('chickadee:soundboard-manifest-changed', { clips: manifest.slice(), groups: groups.slice() });
}

/** Straight from the picked file's own path — no copy step, same as main/customSfx.ts. */
async function ingestPickedFile(
  srcPath: string,
): Promise<{ hash: string; name: string; durationMs: number; sizeBytes: number } | { error: string }> {
  const tempOutputPath = join(cacheDir(), `.tmp-${randomUUID()}${CACHE_EXT}`);
  try {
    const result = await transcodeClip(srcPath, tempOutputPath, 'soundboard', () => {});
    const bytes = await readFile(tempOutputPath);
    const hash = await sha256Hex(bytes);
    const finalPath = cachePath(hash);
    if (existsSync(finalPath)) {
      // Identical processed content already cached (e.g. re-adding the same clip).
      await unlink(tempOutputPath).catch(() => {});
    } else {
      await rename(tempOutputPath, finalPath);
    }
    return {
      hash,
      name: deriveClipName(srcPath.split(/[/\\]/).pop() ?? 'sound'),
      durationMs: result.durationMs,
      sizeBytes: bytes.length,
    };
  } catch (err) {
    await unlink(tempOutputPath).catch(() => {});
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * A stale id (deleted mid-picker) falls back to the FIRST group, not the
 * reserved one — which the user may have deleted, and pointing an ingest at a
 * group that isn't there would orphan the clip until the next load.
 */
function resolveTargetGroupId(groupId: unknown): string {
  if (typeof groupId === 'string' && groups.some((c) => c.id === groupId)) return groupId;
  return groups[0]?.id ?? UNGROUPED_GROUP_ID;
}

/**
 * Shared by the "Add Sound" dialog and a direct OS file drop, so both entry
 * points get identical cap/dedupe/error handling. Sequential because ffmpeg is a
 * real child-process spawn and a large multi-select shouldn't fan out unbounded
 * transcodes. One file failing doesn't abort the rest.
 */
async function ingestFilesIntoGroup(filePaths: string[], groupId: string): Promise<{ errors: string[] }> {
  const errors: string[] = [];
  let changed = false;
  for (const src of filePaths) {
    if (manifest.length >= MAX_LOCAL_SOUNDBOARD_CLIPS) {
      errors.push(`Sound library is full (${MAX_LOCAL_SOUNDBOARD_CLIPS}/${MAX_LOCAL_SOUNDBOARD_CLIPS}) — remove a clip to add more.`);
      break; // stop before wasting an ffmpeg spawn on a pick that can't be added
    }
    const outcome = await ingestPickedFile(src);
    if ('error' in outcome) {
      errors.push(`${src.split(/[/\\]/).pop() ?? 'file'}: ${outcome.error}`);
      continue;
    }
    // The cap decides how the clip LANDS, never whether the pick is refused:
    // an inactive clip is always legal, so hitting 25 costs the user one switch
    // rather than the whole ingest.
    const shared = defaultSharedForGroup(manifest, groupId) && remainingActiveSlots(manifest) > 0;
    const added = addManifestClip(manifest, outcome, MAX_LOCAL_SOUNDBOARD_CLIPS, groupId, shared);
    if (added.changed) {
      manifest = added.manifest;
      changed = true;
    } else if (added.error === 'cap') {
      errors.push(`Sound library is full (${MAX_LOCAL_SOUNDBOARD_CLIPS}/${MAX_LOCAL_SOUNDBOARD_CLIPS}) — remove a clip to add more.`);
      break;
    } else {
      // Reported rather than dropped silently, or the pick appears to do nothing.
      errors.push(`${outcome.name}: already in your library.`);
    }
  }
  if (changed) {
    persistManifest();
    pushManifestChanged();
  }
  return { errors };
}

// Peer-synced clips deliberately have no manifest entry, which meant nothing
// could ever delete them: removeClip only unlinks manifest-backed hashes. The
// scan + sweep below bounds them, using each file's mtime as its last-used
// timestamp rather than a second index that could drift from the bytes.

function manifestHashes(): Set<string> {
  return new Set(manifest.map((c) => c.hash));
}

export function configureSoundboard(): void {
  loadManifest();
  configureSoundboardCache(manifestHashes);
  // Fire-and-forget: a directory scan must never delay window creation. Drops
  // manifest rows whose cache file is gone — they would otherwise stay listed
  // forever and silently no-op on play.
  void sweepCache().then((missing) => {
    if (missing.length === 0) return;
    const gone = new Set(missing);
    manifest = manifest.filter((c) => !gone.has(c.hash));
    persistManifest();
    // Safe before the window exists: pushManifestChanged no-ops until it does,
    // and the renderer's listLibrary() on mount reads the reconciled manifest.
    pushManifestChanged();
  });


  handleInvoke('chickadee:soundboard-add-files', async (_e, groupId: unknown): Promise<{ errors: string[] }> => {
    if (!mainWindow || mainWindow.isDestroyed()) return { errors: [] };
    const target = resolveTargetGroupId(groupId);
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Add sounds',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: [...SUPPORTED_AUDIO_EXTENSIONS].map((ext) => ext.slice(1)) }],
    });
    if (canceled) return { errors: [] };
    return ingestFilesIntoGroup(filePaths, target);
  });

  handleInvoke(
    'chickadee:soundboard-add-files-from-paths',
    async (_e, paths: unknown, groupId: unknown): Promise<{ errors: string[] }> => {
      if (!Array.isArray(paths) || paths.length === 0 || !paths.every((p) => typeof p === 'string')) return { errors: [] };
      const target = resolveTargetGroupId(groupId);
      const filePaths = paths as string[];
      const errors: string[] = [];
      const supported = filePaths.filter((src) => {
        const dot = src.lastIndexOf('.');
        const ext = dot === -1 ? '' : src.slice(dot).toLowerCase();
        const ok = SUPPORTED_AUDIO_EXTENSIONS.has(ext);
        if (!ok) errors.push(`${src.split(/[/\\]/).pop() ?? 'file'}: unsupported file type`);
        return ok;
      });
      const result = await ingestFilesIntoGroup(supported, target);
      return { errors: [...errors, ...result.errors] };
    },
  );

  handleInvoke(
    'chickadee:soundboard-list-library',
    (): { clips: SoundboardLibraryClip[]; groups: SoundboardGroup[] } => ({
      clips: manifest.slice(),
      groups: groups.slice(),
    }),
  );


  handleInvoke(
    'chickadee:soundboard-create-group',
    (_e, name: unknown): { ok: true; group: SoundboardGroup } | { ok: false; error: 'invalid-name' | 'too-many-groups' } => {
      const result = createGroup(groups, randomUUID(), name);
      if ('error' in result) return { ok: false, error: result.error };
      groups = result.groups;
      persistManifest();
      pushManifestChanged();
      return { ok: true, group: result.group };
    },
  );

  handleInvoke('chickadee:soundboard-rename-group', (_e, id: unknown, name: unknown): { ok: boolean } => {
    if (typeof id !== 'string') return { ok: false };
    const result = renameGroup(groups, id, name);
    if (!result) return { ok: false };
    groups = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  // Deleting the LAST group drops its clips (see deleteGroup), so this is
  // the one path besides remove-clip that has cache files to unlink. Persist and
  // push FIRST: the manifest is the source of truth and the unlinks are
  // best-effort, so a failed unlink must not leave a listed clip with no bytes.
  handleInvoke('chickadee:soundboard-delete-group', async (_e, id: unknown): Promise<void> => {
    if (typeof id !== 'string') return;
    const result = deleteGroup(manifest, groups, id);
    manifest = result.clips;
    groups = result.groups;
    persistManifest();
    pushManifestChanged();
    for (const hash of result.removed) await removeCachedClip(hash);
  });

  handleInvoke(
    'chickadee:soundboard-set-clip-shared',
    (_e, hash: unknown, shared: unknown): { ok: true } | { ok: false; error?: 'too-many-active-clips' } => {
      const h = sanitizeContentHash(hash);
      if (!h || typeof shared !== 'boolean') return { ok: false };
      const result = setClipShared(manifest, h, shared);
      if ('error' in result) return { ok: false, error: result.error };
      manifest = result.clips;
      persistManifest();
      pushManifestChanged();
      return { ok: true };
    },
  );

  // The bulk arm of the same switch: ONE mutation for the whole group, so a
  // "share all of these" click costs one persist and one space-wide broadcast.
  // It fills to the cap instead of refusing, so `skipped` — not an error — is
  // what the renderer reports.
  handleInvoke(
    'chickadee:soundboard-set-group-shared',
    (_e, id: unknown, shared: unknown): { ok: boolean; skipped: number } => {
      if (typeof id !== 'string' || typeof shared !== 'boolean') return { ok: false, skipped: 0 };
      // Activating makes room first, so a click on a group that cannot fit
      // swaps instead of activating nothing and reporting every clip skipped.
      const result = setGroupShared(shared ? makeRoomForGroup(manifest, groups, id) : manifest, id, shared);
      manifest = result.clips;
      persistManifest();
      pushManifestChanged();
      return { ok: true, skipped: result.skipped };
    },
  );

  handleInvoke(
    'chickadee:soundboard-move-clip',
    (_e, hash: unknown, groupId: unknown, beforeHash: unknown): void => {
      const h = sanitizeContentHash(hash);
      if (!h || typeof groupId !== 'string') return;
      if (typeof beforeHash !== 'string' && beforeHash !== null && beforeHash !== undefined) return;
      manifest = moveClipToGroup(manifest, h, groupId, beforeHash ?? null);
      persistManifest();
      pushManifestChanged();
    },
  );

  // Group order decides which block of hotkey positions each group
  // occupies (see activeClips' ordering contract) — behaviour, not presentation.
  handleInvoke('chickadee:soundboard-reorder-group', (_e, id: unknown, beforeId: unknown): void => {
    if (typeof id !== 'string') return;
    if (typeof beforeId !== 'string' && beforeId !== null && beforeId !== undefined) return;
    groups = reorderGroup(groups, id, beforeId ?? null);
    persistManifest();
    pushManifestChanged();
  });

  handleInvoke('chickadee:soundboard-rename-clip', (_e, hash: unknown, name: unknown): { ok: boolean } => {
    const h = sanitizeContentHash(hash);
    if (!h) return { ok: false };
    const result = renameClip(manifest, h, name);
    if (!result) return { ok: false };
    manifest = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  // `icon: null` clears the clip's icon (the picker's "None" cell); any other
  // value must be an allowlisted name or the call is a no-op.
  handleInvoke('chickadee:soundboard-set-clip-icon', (_e, hash: unknown, icon: unknown): { ok: boolean } => {
    const h = sanitizeContentHash(hash);
    if (!h) return { ok: false };
    const result = setClipIcon(manifest, h, icon);
    if (!result) return { ok: false };
    manifest = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  // `color: null` or `''` clears the clip's custom accent color; any other
  // value must be a valid #rrggbb hex string.
  handleInvoke('chickadee:soundboard-set-clip-color', (_e, hash: unknown, color: unknown): { ok: boolean } => {
    const h = sanitizeContentHash(hash);
    if (!h) return { ok: false };
    const result = setClipColor(manifest, h, color);
    if (!result) return { ok: false };
    manifest = result;
    persistManifest();
    pushManifestChanged();
    return { ok: true };
  });

  handleInvoke('chickadee:soundboard-remove-clip', async (_e, hash: unknown): Promise<void> => {
    const h = sanitizeContentHash(hash);
    if (!h || !manifest.some((c) => c.hash === h)) return;
    manifest = manifest.filter((c) => c.hash !== h);
    persistManifest();
    await removeCachedClip(h);
    pushManifestChanged();
  });

  // Content-addressed cache IO, shared by local ingest output and by P2P-synced
  // clips written through useSoundboardSync.

  /**
   * Index-aligned with the input — the contract every caller relies on. Every
   * call site is inherently a batch, so a per-hash channel meant up to ~84 IPC
   * round-trips for one question. `access` rather than `existsSync` because a
   * synchronous stat here blocks the main process and everything queued on it.
   */
  handleInvoke('chickadee:soundboard-cache-has-many', (_e, hashes: unknown): Promise<boolean[]> => cacheHasMany(hashes));

  handleInvoke('chickadee:soundboard-cache-read', async (_e, hash: unknown): Promise<Uint8Array | null> => {
    const h = sanitizeContentHash(hash);
    return h ? readCachedClip(h) : null;
  });

  handleInvoke('chickadee:soundboard-storage-stats', (): Promise<SoundboardStorageStats> => storageStats());

  handleInvoke('chickadee:soundboard-clear-synced', async (): Promise<SoundboardStorageStats> => {
    await clearSyncedCache();
    // The renderer's sync hook caches "already have this hash" in memory, so
    // without this it would never re-request what was just deleted (peer clips
    // would stay dim until an app restart). It clears those sets and re-plans.
    pushToRenderer('chickadee:soundboard-cache-cleared', null);
    return storageStats();
  });

  handleInvoke('chickadee:soundboard-cache-begin-write', (_e, hash: unknown): boolean => beginCacheWrite(hash));

  handleInvoke('chickadee:soundboard-cache-write-chunk', (_e, hash: unknown, chunk: unknown): Promise<void> =>
    writeCacheChunk(hash, chunk),
  );

  handleInvoke('chickadee:soundboard-cache-end-write', async (_e, hash: unknown): Promise<void> => {
    const h = await endCacheWrite(hash);
    // The panel probes the cache once per advertised hash SET, which a completed
    // fetch doesn't change — without this its tiles stay dim at "syncing..."
    // until the peer roster moves or the panel remounts.
    pushToRenderer('chickadee:soundboard-cache-added', h);
  });

  handleInvoke('chickadee:soundboard-cache-abort-write', (_e, hash: unknown): Promise<void> => abortCacheWrite(hash));

  app.on('will-quit', destroyCacheWrites);
}
