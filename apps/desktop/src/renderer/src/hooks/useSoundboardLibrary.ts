import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ClientMessage,
  SoundboardGroup,
  SoundboardClipMeta,
  SoundboardIconName,
  SoundboardLibraryClip,
} from '@chickadee/shared';
import { MAX_ACTIVE_SOUNDBOARD_CLIPS, activeClips, deriveSharedClipMeta } from '@chickadee/shared';
import { useAutoClearError } from './useAutoClearError';

/**
 * A manifest send fans out to every member of the Space, and toggling clips one
 * at a time is a burst by nature — so the wire is coalesced while everything
 * local (disk, the serving gate, the playback gate, trigger positions, both
 * panels) still lands on the click. Safe because retraction is enforced by those
 * LOCAL gates, not by what peers currently believe.
 *
 * Still worth the debounce now that the mirror is a `space-delta` and no longer
 * drags the sender's avatar along with it: a burst of 50 toggles is 50 fan-outs
 * to every member either way, and each one re-plans sync on every receiver.
 */
const BROADCAST_DEBOUNCE_MS = 300;

export interface SoundboardLibraryArgs {
  send: (message: ClientMessage) => void;
  /** Keeps a future reconnect's `join` payload current (useSignaling.setSoundboardClips). */
  setSoundboardClips: (clips: SoundboardClipMeta[]) => void;
  enabled: boolean;
  /** Custom clips specifically — off stops syncing them out and stops adding new ones, without deleting what's already local. */
  customEnabled: boolean;
  /**
   * Per-POSITION tile colours when the user colours by position, else null. Advertised
   * in place of each clip's own colour, so peers see the pad layout too.
   *
   * It arrives here because the manifest broadcast is the one thing a settings
   * key cannot reach on its own: this is derived from `library`, which a position
   * recolour does not touch.
   */
  positionColors: readonly string[] | null;
}

export interface SoundboardLibrary {
  /** The user's full local library, up to MAX_LOCAL_SOUNDBOARD_CLIPS regardless of active state — what Settings' sounds manager lists. */
  ownClips: SoundboardLibraryClip[];
  groups: SoundboardGroup[];
  /** Clips this user has marked shared, in display order — what the panel shows and what's advertised to peers. */
  activeOwnClips: SoundboardLibraryClip[];
  activeClipCount: number;
  /** Opens the native picker and ingests into `groupId` (omit for Ungrouped) — e.g. that group's own "Add Sound" button. */
  addFiles: (groupId?: string) => void;
  /** Same ingest pipeline, skipping the picker — for files dropped directly onto a group's drop zone. */
  addFilesFromPaths: (paths: string[], groupId?: string) => void;
  /** True while a pick/ingest is in flight — callers disable every "Add Sound" button meanwhile, since the native dialog is effectively singleton. */
  isAddingFiles: boolean;
  removeClip: (hash: string) => void;
  addError: string | null;
  createGroup: (name: string) => void;
  renameGroup: (id: string, name: string) => void;
  deleteGroup: (id: string) => void;
  /** Advertise or retract ONE clip. */
  setClipShared: (hash: string, shared: boolean) => void;
  /** The bulk arm of the same switch, over every clip in a group. Fills to the cap; whatever didn't fit is reported through `actionError`. */
  setGroupShared: (id: string, shared: boolean) => void;
  /** Move a clip to a group and/or reposition it — drag position IS clip order. `beforeHash: null` appends to the end. */
  moveClip: (hash: string, groupId: string, beforeHash: string | null) => void;
  /** Reposition a group. `beforeId: null` moves it to the end. Order decides which hotkey positions its clips occupy. */
  reorderGroup: (id: string, beforeId: string | null) => void;
  renameClip: (hash: string, name: string) => void;
  /** Set a clip's tile icon, or `null` to clear it. Advertised to peers, so it also re-broadcasts the manifest. */
  setClipIcon: (hash: string, icon: SoundboardIconName | null) => void;
  /** Set a clip's custom tile color, or `null`/`''` to clear it. Advertised to peers, so it also re-broadcasts the manifest. */
  setClipColor: (hash: string, color: string | null) => void;
  /** Surfaces why an action was blocked (i.e. it hit the active-clip cap). */
  actionError: string | null;
}

const CAP_ERROR_MESSAGE = `All ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active-clip slots are in use. Deactivate or remove a sound first.`;

/** A bulk activation that hit the cap is a partial success, not a failure — say what didn't fit, not what went wrong. */
function skippedMessage(skipped: number): string {
  return `${skipped} clip${skipped === 1 ? '' : 's'} could not be activated due to the ${MAX_ACTIVE_SOUNDBOARD_CLIPS}-clip limit.`;
}

/**
 * Owns "my own" soundboard clips + groups: mirrors the main-process
 * library (ffmpeg ingest output — see main/soundboardLibrary.ts) into React
 * state, and keeps the SHARED subset synced to peers via the manifest mirror
 * pattern (CLAUDE.md Pattern 1, like avatar-state) — both a live `send()`
 * for the current connection and the join-payload ref for the next one.
 * Sharing is per-clip (SoundboardLibraryClip.shared), with the group toggle
 * as a bulk write over its clips — see @chickadee/shared's soundboard.ts for
 * the cap math this hook delegates to via the main-process IPC handlers, which
 * enforce it authoritatively.
 * Custom-clip BYTES are synced separately (useSoundboardSync); this hook
 * only ever moves small metadata.
 */
export function useSoundboardLibrary({ send, setSoundboardClips, enabled, customEnabled, positionColors }: SoundboardLibraryArgs): SoundboardLibrary {
  const [library, setLibrary] = useState<{ clips: SoundboardLibraryClip[]; groups: SoundboardGroup[] }>({
    clips: [],
    groups: [],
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
  // SHARED-group clips are ever advertised, regardless of flags.
  const meta = useMemo<SoundboardClipMeta[]>(
    () => (enabled && customEnabled ? deriveSharedClipMeta(library.clips, library.groups, positionColors) : []),
    // `positionColors` is load-bearing here: it is a SETTING, so a recolour changes
    // neither flag nor `library`, and without it `metaKey` never moves and peers
    // keep the old fill until an unrelated library edit shakes it loose.
    [enabled, customEnabled, library, positionColors],
  );

  // Send-on-local-change + keep the join ref fresh.
  //
  // Keyed on a VALUE signature of the advertised manifest, never on `library`
  // identity: this message fans out to the WHOLE space (broadcastSpace), and
  // most library mutations don't change what's advertised at all — renaming or
  // reordering an INACTIVE group, moving clips between two inactive ones,
  // adding a clip to one. Identity-keyed, every one of those re-broadcast a
  // byte-identical manifest to every member of the space.
  //
  // Every advertised field must appear here. `icon` and `color` in particular:
  // without them the signature is unchanged by a cosmetic edit, this effect
  // short-circuits, and peers keep rendering the old glyph or fill until some
  // unrelated change happens to move the key. Colours are `#rrggbb`, so they
  // can't contain either separator.
  const metaKey = useMemo(
    () => meta.map((c) => `${c.hash}:${c.name}:${c.group}:${c.icon ?? ''}:${c.color ?? ''}`).join('|'),
    [meta],
  );
  const sentKeyRef = useRef<string | null>(null);

  // The join-payload ref is written IMMEDIATELY, never debounced: it feeds the
  // next join(), and a reconnect landing inside the debounce window would
  // otherwise advertise a manifest the user has already changed.
  useEffect(() => {
    setSoundboardClips(meta);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaKey, setSoundboardClips]);

  // `sentKeyRef` is written when the timer FIRES, not when it's armed, so a
  // toggle-on-then-off inside the window re-runs this effect, matches the
  // last-sent key and cancels the pending send outright — the burst costs zero
  // fan-outs rather than two.
  useEffect(() => {
    if (sentKeyRef.current === metaKey) return;
    const timer = setTimeout(() => {
      sentKeyRef.current = metaKey;
      send({ type: 'soundboard-manifest-state', clips: meta });
    }, BROADCAST_DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // `meta` is the value `metaKey` summarizes — keying on both would defeat the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metaKey, send]);

  const addFiles = useCallback(
    (groupId?: string) => {
      if (!enabled || !customEnabled || isAddingFiles) return;
      setIsAddingFiles(true);
      void window.chickadee?.soundboard.addFiles(groupId).then((result) => {
        if (result?.errors.length) setAddError(result.errors.join('\n'));
        setIsAddingFiles(false);
      });
    },
    [enabled, customEnabled, isAddingFiles, setAddError],
  );

  const addFilesFromPaths = useCallback(
    (paths: string[], groupId?: string) => {
      if (!enabled || !customEnabled || isAddingFiles || paths.length === 0) return;
      setIsAddingFiles(true);
      void window.chickadee?.soundboard.addFilesFromPaths(paths, groupId).then((result) => {
        if (result?.errors.length) setAddError(result.errors.join('\n'));
        setIsAddingFiles(false);
      });
    },
    [enabled, customEnabled, isAddingFiles, setAddError],
  );

  const removeClip = useCallback(
    (hash: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'remove-clip', hash });
    },
    [enabled],
  );

  const createGroup = useCallback(
    (name: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'create-group', name }).then((result) => {
        if (!result?.ok) {
          setActionError(
            result?.error === 'too-many-groups' ? "You've reached the group limit." : 'Enter a group name.',
          );
        }
      });
    },
    [enabled, setActionError],
  );

  const renameGroup = useCallback(
    (id: string, name: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'rename-group', id, name }).then((result) => {
        if (!result?.ok) setActionError('Enter a group name.');
      });
    },
    [enabled, setActionError],
  );

  const deleteGroup = useCallback(
    (id: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'delete-group', id });
    },
    [enabled],
  );

  const setClipShared = useCallback(
    (hash: string, shared: boolean) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'set-clip-shared', hash, shared }).then((result) => {
        if (result?.error === 'too-many-active-clips') setActionError(CAP_ERROR_MESSAGE);
      });
    },
    [enabled, setActionError],
  );

  const setGroupShared = useCallback(
    (id: string, shared: boolean) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'set-group-shared', id, shared }).then((result) => {
        if (result?.skipped) setActionError(skippedMessage(result.skipped));
      });
    },
    [enabled, setActionError],
  );

  const moveClip = useCallback(
    (hash: string, groupId: string, beforeHash: string | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'move-clip', hash, groupId, beforeHash });
    },
    [enabled],
  );

  const reorderGroup = useCallback(
    (id: string, beforeId: string | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'reorder-group', id, beforeId });
    },
    [enabled],
  );

  const renameClip = useCallback(
    (hash: string, name: string) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'rename-clip', hash, name }).then((result) => {
        if (!result?.ok) setActionError('Enter a sound name.');
      });
    },
    [enabled, setActionError],
  );

  const setClipIcon = useCallback(
    (hash: string, icon: SoundboardIconName | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'set-clip-icon', hash, icon }).then((result) => {
        if (!result?.ok) setActionError("Couldn't set that icon.");
      });
    },
    [enabled, setActionError],
  );

  const setClipColor = useCallback(
    (hash: string, color: string | null) => {
      if (!enabled) return;
      void window.chickadee?.soundboard.edit({ type: 'set-clip-color', hash, color }).then((result) => {
        if (!result?.ok) setActionError("Couldn't set that color.");
      });
    },
    [enabled, setActionError],
  );

  // Derived from `library` only, so memoize on it: consumers mirror
  // activeOwnClips into refs and feed it to memos of their own (see App's
  // activeOwnHashes), which a fresh array identity every render would defeat.
  const activeOwnClips = useMemo(() => activeClips(library.clips, library.groups), [library]);

  return {
    ownClips: library.clips,
    groups: library.groups,
    activeOwnClips,
    activeClipCount: activeOwnClips.length,
    addFiles,
    addFilesFromPaths,
    isAddingFiles,
    removeClip,
    addError,
    createGroup,
    renameGroup,
    deleteGroup,
    setClipShared,
    setGroupShared,
    moveClip,
    reorderGroup,
    renameClip,
    setClipIcon,
    setClipColor,
    actionError,
  };
}
