import { useEffect, useMemo } from 'react';
import type { SoundboardClipMeta } from '@chickadee/shared';
import { deriveSharedClipMeta } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';
import { useSoundboardLibrary } from './useSoundboardLibrary';

export interface SoundboardManifestArgs {
  setMirror: SetMirror;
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
 * Keeps the SHARED subset of the user's library advertised to peers through the
 * manifest mirror, set on the Local Peer, which holds the wire back to coalesce a
 * burst of toggles and carries the latest value in every join. Custom-clip BYTES
 * are synced separately (useSoundboardSync); this hook only ever moves small
 * metadata.
 */
export function useSoundboardManifest({
  setMirror,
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
    // neither flag nor `library`, and without it the manifest never moves and
    // peers keep the old fill until an unrelated library edit shakes it loose.
    [enabled, customEnabled, library, positionColors],
  );

  // Most library edits leave the advertised manifest as it was (renaming or
  // reordering an inactive group, adding a clip to one); the Local Peer compares
  // the whole payload, so those reach nobody.
  useEffect(() => {
    setMirror('soundboard-manifest-state', { clips: meta });
  }, [meta, setMirror]);
}
