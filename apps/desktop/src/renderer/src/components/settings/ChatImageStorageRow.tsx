import { useEffect, useState } from 'react';
import type { ChatImageStorageStats } from '../../../../ipc/channels';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import { ArmLabel } from '../ArmLabel';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { SettingsRow } from './SettingsRow';
import { ROWS } from './settingsRows';

interface ChatImageStorageRowProps {
  disabled?: boolean;
}

/**
 * The chat image cache's on-disk footprint, and the manual reclaim.
 *
 * Unlike the soundboard's there is no yours/theirs split to show, because there
 * is no manifest to derive one from — one population, one lifetime. That makes
 * the warning honest rather than pedantic: images YOU sent have no copy anywhere
 * else, so clearing loses them for good, and they age out on their own after 30
 * days. Self-contained for the same reason as SoundboardStorageRow: it reads and
 * mutates main-process state nothing else in Settings touches.
 */
export function ChatImageStorageRow({ disabled }: ChatImageStorageRowProps): React.JSX.Element {
  const [stats, setStats] = useState<ChatImageStorageStats | null>(null);
  const [clearing, setClearing] = useState(false);
  const clear = useArmThenConfirm();

  useEffect(() => {
    let cancelled = false;
    void window.chickadee?.chatImages.storage.stats().then((next) => {
      if (!cancelled) setStats(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Confirmed because images you sent exist nowhere else.
  function handleClear(): void {
    setClearing(true);
    void window.chickadee?.chatImages.storage.clear().then((next) => {
      setStats(next);
      setClearing(false);
    });
  }

  const hint = stats ? (
    <>
      <strong>{formatBytes(stats.bytes)}</strong> across {stats.count} image
      {stats.count === 1 ? '' : 's'}. Cached images are deleted after 30 days, including ones you sent.
    </>
  ) : (
    'Reading...'
  );

  return (
    <SettingsRow row={ROWS.imageStorage} hint={hint} disabled={disabled}>
      <button
        className="seg-btn"
        {...clear.bind(handleClear)}
        disabled={disabled || !stats || stats.count === 0 || clearing}
        title={clear.armed ? undefined : 'Delete every cached chat image, including ones you sent.'}
      >
        <ArmLabel armed={clear.armed} size={13} confirm="Confirm clear?">
          Clear image cache
        </ArmLabel>
      </button>
    </SettingsRow>
  );
}
