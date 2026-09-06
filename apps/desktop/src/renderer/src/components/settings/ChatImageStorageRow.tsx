import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { ChatImageStorageStats } from '../../../../ipc/channels';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { SettingsRow } from './SettingsRow';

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
  const [armed, setArmed] = useState(false);
  const { arm, cancel } = useDismissTimeout(() => setArmed(false));

  useEffect(() => {
    let cancelled = false;
    void window.chickadee?.chatImages.storage.stats().then((next) => {
      if (!cancelled) setStats(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Arm-then-confirm: this deletes images that exist nowhere else.
  function handleClear(): void {
    if (!armed) {
      setArmed(true);
      arm(4000);
      return;
    }
    cancel();
    setArmed(false);
    setClearing(true);
    void window.chickadee?.chatImages.storage.clear().then((next) => {
      setStats(next);
      setClearing(false);
    });
  }

  const hint = stats ? (
    <>
      <strong>{formatBytes(stats.bytes)}</strong> across {stats.count} image
      {stats.count === 1 ? '' : 's'}. Images are stored only on the devices that received them, so
      they age out after 30 days — including ones you sent.
    </>
  ) : (
    'Reading...'
  );

  return (
    <SettingsRow label="Image storage" hint={hint} disabled={disabled}>
      <button
        className={`seg-btn${armed ? ' seg-btn--armed-danger' : ''}`}
        disabled={disabled || !stats || stats.count === 0 || clearing}
        title={armed ? undefined : 'Delete every cached chat image, including ones you sent.'}
        onClick={handleClear}
      >
        {armed ? (
          <>
            <AlertTriangle size={12} />
            <span>Confirm clear?</span>
          </>
        ) : (
          'Clear image cache'
        )}
      </button>
    </SettingsRow>
  );
}
