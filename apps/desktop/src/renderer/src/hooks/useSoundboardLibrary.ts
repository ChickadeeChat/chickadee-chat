import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClientMessage,
  SoundboardCategory,
  SoundboardClipMeta,
  SoundboardIconName,
  SoundboardLibraryClip,
} from '@chickadee/shared';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  activeClips,
  computeSoundboardStats,
  deriveSharedClipMeta,
  type SoundboardStats,
} from '@chickadee/shared';
import { useAutoClearError } from './useAutoClearError';

export interface SoundboardLibraryArgs {
  send: (message: ClientMessage) => void;
  /** Keeps a future reconnect's `join` payload current (useSignaling.setSoundboardClips). */
  setSoundboardClips: (clips: SoundboardClipMeta[]) => void;
  enabled: boolean;
  /** Custom clips specifically — off stops syncing them out and stops adding new ones, without deleting what's already local. */
  customEnabled: boolean;
}

export interface SoundboardLibrary {
  /** The user's full local library, up to MAX_LOCAL_SOUNDBOARD_CLIPS regardless of category/shared state — what Settings' sounds manager lists. */
  ownClips: SoundboardLibraryClip[];
  categories: SoundboardCategory[];
  /** Clips in a currently-shared category — what the trigger popover shows and what's advertised to peers. */
  activeOwnClips: SoundboardLibraryClip[];
  stats: SoundboardStats;
  /** Opens the native picker and ingests into `categoryId` (omit for Uncategorized) — e.g. that category's own "Add Sound" button. */
  addFiles: (categoryId?: string) => void;
  /** Same ingest pipeline, skipping the picker — for files dropped directly onto a category's drop zone. */
  addFilesFromPaths: (paths: string[], categoryId?: string) => void;
  /** True while a pick/ingest is in flight — callers disable every "Add Sound" button meanwhile, since the native dialog is effectively singleton. */
  isAddingFiles: boolean;
  removeClip: (hash: string) => void;
  addError: string | null;
  createCategory: (name: string) => void;
  renameCategory: (id: string, name: string) => void;
  deleteCategory: (id: string) => void;
  setCategoryShared: (id: string, shared: boolean) => void;
  /** Move a clip to a category and/or reposition it — drag position IS clip order. `beforeHash: null` appends to the end. */
  moveClip: (hash: string, categoryId: string, beforeHash: string | null) => void;
  /** Reposition a category. `beforeId: null` moves it to the end. Order decides which hotkey positions its clips occupy. */
  reorderCategory: (id: string, beforeId: string | null) => void;
  renameClip: (hash: string, name: string) => void;
  /** Set a clip's tile icon, or `null` to clear it. Advertised to peers, so it also re-broadcasts the manifest. */
  setClipIcon: (hash: string, icon: SoundboardIconName | null) => void;
  /** Set a clip's custom tile accent color, or `null`/`''` to clear it (local-only). */
  setClipColor: (hash: string, color: string | null) => void;
  /** Surfaces why a category/move action was blocked (e.g. hit the active-clip or shared-category cap). */
  actionError: string | null;
}

const CAP_ERROR_MESSAGES: Record<string, string> = {
  'too-many-shared-categories': 'You can already share 2 categories — unshare one first.',
  'too-many-active-clips': `That would exceed the ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active-clip limit — remove or move some clips first.`,
};

/**
 * Owns "my own" soundboard clips + categories: mirrors the main-process
 * library (ffmpeg ingest output — see main/soundboardLibrary.ts) into React
 * state, and keeps the SHARED subset synced to peers via the manifest mirror
 * pattern (CLAUDE.md Pattern 1, like avatar-state) — both a live `send()`
 * for the current connection and the join-payload ref for the next one.
 * Sharing is whole-category (SoundboardCategory.shared) — see
 * @chickadee/shared's soundboard.ts for the cap math this hook delegates to
 * via the main-process IPC handlers, which enforce it authoritatively.
 * Custom-clip BYTES are synced separately (useSoundboardSync); this hook
 * only ever moves small metadata.
 */
export function useSoundboardLibrary({ send, setSoundboardClips, enabled, customEnabled }: SoundboardLibraryArgs): SoundboardLibrary {
  const [library, setLibrary] = useState<{ clips: SoundboardLibraryClip[]; categories: SoundboardCategory[] }>({
    clips: [],
    categories: [],
  });
  const [addError, setAddError] = useAutoClearError();
  const [actionError, setActionError] = useAutoClearError();
  const [isAddingFiles, setIsAddingFiles] = useState(false);

  // Mirrors main's library regardless of `enabled` — Settings should still
  // list existing clips while the feature is toggled off, just not sync/play them.
  useEffect(() => {
    if (!window.chickadee) return;
    let cancelled = false;
    void window.chickadee.soundboard.listLibrary().then((lib) => {
      if (!cancelled) setLibrary(lib);
    });
    return window.chickadee.soundboard.onLibraryChanged((lib) => {
      setLibrary(lib);
    });
  }, []);

  // Disabled (either flag) yields an EMPTY manifest — an explicit retraction to
  // already-connected peers, not just a locally-hidden button. Only
  // SHARED-category clips are ever advertised, regardless of flags.
  const meta = useMemo<SoundboardClipMeta[]>(
    () => (enabled && customEnabled ? deriveSharedClipMeta(library.clips, library.categories) : []),
    [enabled, customEnabled, library],
  );

  // Send-on-local-change (mirrors handleSaveAccent) + keep the join ref fresh.
  //
  // Keyed on a VALUE signature of the advertised manifest, never on `library`
  // identity: this message fans out to the WHOLE space (broadcastSpace), and
  // most library mutations don't change what's advertised at all — renaming or
  // reordering an INACTIVE category, moving clips between two inactive ones,
  // adding a clip to one. Identity-keyed, every one of those re-broadcast a
  // byte-identical manifest to every member of the space.
  //
  // Every advertised field must appear here. `icon` in particular: without it
  // the signature is unchanged by an icon edit, this effect short-circuits, and
  // peers keep rendering the old glyph until some unrelated change happens to
  // move the key.
  const metaKey = useMemo(
    () => meta.map((c) => `${c.hash}:${c.name}:${c.category}:${c.icon ?? ''}`).join('|'),
    [meta],
  );
  const sentKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (sentKeyRef.current === metaKey) return;
    sentKeyRef.current = metaKey;
    setSoundboardClips(meta);
    send({ type: 'soundboard-manifest-state', clips: meta });
    // `meta` is the value `metaKey` summarizes — keying on both would defeat the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaKey, send, setSoundboardClips]);

  const addFiles = useCallback(
    (categoryId?: string) => {
      if (!enabled || !customEnabled || isAddingFiles) return;
      setIsAddingFiles(true);
      void window.chickadee?.soundboard.addFiles(categoryId).then((result) => {
        if (result?.errors.length) setAddError(result.errors.join('\n'));
        setIsAddingFiles(false);
      });
    },
    [enabled, customEnabled, isAddingFiles, setAddError],
  );

  const addFilesFromPaths = useCallback(
    (paths: string[], categoryId?: string) => {
      if (!enabled || !customEnabled || isAddingFiles || paths.length === 0) return;
      setIsAddingFiles(true);
      void window.chickadee?.soundboard.addFilesFromPaths(paths, categoryId).then((result) => {
        if (result?.errors.length) setAddError(result.errors.join('\n'));
        setIsAddingFiles(false);
      });
    },
    [enabled, customEnabled, isAddingFiles, setAddError],
  );

  const removeClip = useCallback(
    (hash: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.removeClip(hash);
    },
    [enabled],
  );

  const createCategory = useCallback(
    (name: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.createCategory(name).then((result) => {
        if (!result?.ok) {
          setActionError(
            result?.error === 'too-many-categories' ? "You've reached the category limit." : 'Enter a category name.',
          );
        }
      });
    },
    [enabled, setActionError],
  );

  const renameCategory = useCallback(
    (id: string, name: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.renameCategory(id, name).then((result) => {
        if (!result?.ok) setActionError('Enter a category name.');
      });
    },
    [enabled, setActionError],
  );

  const deleteCategory = useCallback(
    (id: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.deleteCategory(id);
    },
    [enabled],
  );

  const setCategoryShared = useCallback(
    (id: string, shared: boolean) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.setCategoryShared(id, shared).then((result) => {
        if (!result?.ok && result?.error) setActionError(CAP_ERROR_MESSAGES[result.error]);
      });
    },
    [enabled, setActionError],
  );

  const moveClip = useCallback(
    (hash: string, categoryId: string, beforeHash: string | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.moveClip(hash, categoryId, beforeHash).then((result) => {
        if (!result?.ok && result?.error) setActionError(CAP_ERROR_MESSAGES[result.error]);
      });
    },
    [enabled, setActionError],
  );

  const reorderCategory = useCallback(
    (id: string, beforeId: string | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.reorderCategory(id, beforeId);
    },
    [enabled],
  );

  const renameClip = useCallback(
    (hash: string, name: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.renameClip(hash, name).then((result) => {
        if (!result?.ok) setActionError('Enter a sound name.');
      });
    },
    [enabled, setActionError],
  );

  const setClipIcon = useCallback(
    (hash: string, icon: SoundboardIconName | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.setClipIcon(hash, icon).then((result) => {
        if (!result?.ok) setActionError("Couldn't set that icon.");
      });
    },
    [enabled, setActionError],
  );

  const setClipColor = useCallback(
    (hash: string, color: string | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.setClipColor(hash, color).then((result) => {
        if (!result?.ok) setActionError("Couldn't set that color.");
      });
    },
    [enabled, setActionError],
  );

  // Derived from `library` only, so memoize on it: consumers mirror
  // activeOwnClips into refs and feed it to memos of their own (see App's
  // activeOwnHashes), which a fresh array identity every render would defeat.
  const activeOwnClips = useMemo(() => activeClips(library.clips, library.categories), [library]);
  const stats = useMemo(() => computeSoundboardStats(library.clips, library.categories), [library]);

  return {
    ownClips: library.clips,
    categories: library.categories,
    activeOwnClips,
    stats,
    addFiles,
    addFilesFromPaths,
    isAddingFiles,
    removeClip,
    addError,
    createCategory,
    renameCategory,
    deleteCategory,
    setCategoryShared,
    moveClip,
    reorderCategory,
    renameClip,
    setClipIcon,
    setClipColor,
    actionError,
  };
}
