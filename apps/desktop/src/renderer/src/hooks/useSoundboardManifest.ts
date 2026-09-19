import { useEffect, useMemo, useRef } from 'react';
import type { ClientMessage, SoundboardClipMeta } from '@chickadee/shared';
import { deriveSharedClipMeta } from '@chickadee/shared';
import { useSoundboardLibrary } from './useSoundboardLibrary';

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

export interface SoundboardManifestArgs {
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

/**
 * Keeps the SHARED subset of the user's library advertised to peers via the
 * manifest mirror pattern (CLAUDE.md Pattern 1, like avatar-state): both a live
 * `send()` for the current connection and the join-payload ref for the next
 * one. Custom-clip BYTES are synced separately (useSoundboardSync); this hook
 * only ever moves small metadata.
 */
export function useSoundboardManifest({
  send,
  setSoundboardClips,
  enabled,
  customEnabled,
  positionColors,
}: SoundboardManifestArgs): void {
  const library = useSoundboardLibrary();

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
}
