import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { SoundboardLibraryClip, SoundboardStorageStats } from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { SettingsRow } from './SettingsRow';

interface SoundboardStorageRowProps {
  /** The own-clip library — only used as a refresh trigger, since adding/removing a clip shifts `ownBytes`. */
  clips: SoundboardLibraryClip[];
}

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
export function SoundboardStorageRow({ clips }: SoundboardStorageRowProps): React.JSX.Element {
  const [stats, setStats] = useState<SoundboardStorageStats | null>(null);
  const [clearing, setClearing] = useState(false);
  const [armed, setArmed] = useState(false);
  const { arm, cancel } = useDismissTimeout(() => setArmed(false));

  useEffect(() => {
    let cancelled = false;
    void window.chickadee?.soundboard.storage.stats().then((next) => {
      if (!cancelled) setStats(next);
    });
    return () => {
      cancelled = true;
    };
  }, [clips]);

  // Arm-then-confirm, matching the category Delete button right above it.
  // Low-stakes (cleared clips re-sync automatically) but still a delete, so it
  // shouldn't fire on a single stray click.
  function handleClear(): void {
    if (!armed) {
      setArmed(true);
      arm(4000);
      return;
    }
    cancel();
    setArmed(false);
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
          — <strong>{formatBytes(stats.syncedBytes)}</strong> across {stats.syncedCount} clip
          {stats.syncedCount === 1 ? '' : 's'} synced from others. They re-sync automatically if still shared.
        </>
      ) : (
        ' — nothing synced from others.'
      )}
    </>
  ) : (
    'Reading...'
  );

  return (
    <SettingsRow label="Sound storage" hint={hint}>
      <button
        className={`seg-btn${armed ? ' seg-btn--armed-danger' : ''}`}
        disabled={!stats || stats.syncedCount === 0 || clearing}
        title={armed ? undefined : "Delete every clip synced from other people. Your own sounds aren't touched."}
        onClick={handleClear}
      >
        {armed ? (
          <>
            <AlertTriangle size={12} />
            <span>Confirm clear?</span>
          </>
        ) : (
          'Clear synced sounds'
        )}
      </button>
    </SettingsRow>
  );
}
