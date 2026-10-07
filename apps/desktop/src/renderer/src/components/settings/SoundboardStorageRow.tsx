import { useEffect, useState } from 'react';
import type { SoundboardStorageStats } from '@chickadee/shared';
import { useSoundboardLibrary } from '../../hooks/useSoundboardLibrary';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { SettingsRow } from './SettingsRow';
import { ROWS } from './settingsRows';

/**
 * The clip cache's on-disk footprint, split into "yours" and "synced from
 * others", plus the manual reclaim for the synced half.
 *
 * This exists because peer-synced clips are otherwise completely invisible:
 * they're deliberately not in the manifest (they aren't the user's own
 * sounds), so the sounds manager above never lists them and no per-clip
 * control can. Given sync is opt-out rather than prompted per transfer, the
 * bytes other people's clips occupy should at minimum be visible and
 * reclaimable. main/soundboardLibrary.ts also ages them out automatically at
 * startup (SYNCED_CLIP_TTL_MS); this is the impatient path.
 *
 * Self-contained on purpose — it reads and mutates main-process state with no
 * bearing on anything else in Settings, so it talks to the bridge directly
 * rather than threading four more props through SettingsModal (same call
 * SoundboardManager's own preview button makes with playClip).
 */
export function SoundboardStorageRow(): React.JSX.Element {
  // Only a refresh trigger: adding or removing a clip shifts `ownBytes`.
  const { clips } = useSoundboardLibrary();
  const [stats, setStats] = useState<SoundboardStorageStats | null>(null);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void window.chickadee?.soundboard.storage.stats().then((next) => {
      if (!cancelled) setStats(next);
    });
    return () => {
      cancelled = true;
    };
  }, [clips]);

  function handleClear(): void {
    setClearing(true);
    void window.chickadee?.soundboard.storage.clearSynced().then((next) => {
      setStats(next);
      setClearing(false);
    });
  }

  const hint = stats ? (
    <>
      <strong>{formatBytes(stats.ownBytes + stats.syncedBytes)}</strong> on disk
      {stats.syncedCount > 0 ? (
        <>
          {' '}
          (<strong>{formatBytes(stats.syncedBytes)}</strong> across {stats.syncedCount} synced clip
          {stats.syncedCount === 1 ? '' : 's'}).
        </>
      ) : (
        ', nothing synced from others.'
      )}
    </>
  ) : (
    'Reading...'
  );

  return (
    <SettingsRow row={ROWS.soundStorage} hint={hint}>
      <button
        className="seg-btn"
        disabled={!stats || stats.syncedCount === 0 || clearing}
        title="Delete every clip synced from other people. Your own sounds aren't touched."
        onClick={handleClear}
      >
        Clear synced sounds
      </button>
    </SettingsRow>
  );
}
