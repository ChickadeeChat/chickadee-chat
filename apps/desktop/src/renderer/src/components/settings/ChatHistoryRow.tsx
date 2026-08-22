import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { SettingsRow } from './SettingsRow';

/**
 * "X across N rooms" + an arm-then-confirm clear.
 *
 * Reads and mutates the bridge directly rather than threading props through
 * `SettingsModal`, since it shares no state with anything else there — the same
 * shape as `SoundboardStorageRow`.
 */
export function ChatHistoryRow({ disabled }: { disabled: boolean }): React.JSX.Element {
  const [stats, setStats] = useState<{ bytes: number; rooms: number } | null>(null);
  const [armed, setArmed] = useState(false);
  const { arm, cancel } = useDismissTimeout(() => setArmed(false));

  const refresh = useCallback(() => {
    void window.chickadee?.chatHistory
      ?.stats()
      .then(setStats)
      .catch(() => setStats(null));
  }, []);

  useEffect(refresh, [refresh]);

  // Turning the toggle off erases the stored logs, so the size shown here has
  // to re-read rather than keep reporting what used to be on disk.
  useEffect(() => {
    if (disabled) refresh();
  }, [disabled, refresh]);

  function handleClear(): void {
    if (!armed) {
      setArmed(true);
      arm(4000);
      return;
    }
    cancel();
    setArmed(false);
    void window.chickadee?.chatHistory?.clear().then(refresh);
  }

  const empty = !stats || stats.rooms === 0;

  return (
    <SettingsRow
      label="Saved messages"
      hint={
        empty
          ? 'Nothing saved yet.'
          : `${formatBytes(stats.bytes)} across ${stats.rooms} room${stats.rooms === 1 ? '' : 's'}.`
      }
    >
      <button
        // Same control + arm-then-confirm styling as SoundboardStorageRow's
        // "Clear synced sounds", since it's the same kind of action.
        className={`seg-btn${armed ? ' seg-btn--armed-danger' : ''}`}
        onClick={handleClear}
        disabled={empty}
        title={armed ? undefined : 'Delete every saved room log from this device.'}
      >
        {armed ? (
          <>
            <AlertTriangle size={13} />
            Confirm clear?
          </>
        ) : (
          <>
            <Trash2 size={13} />
            Clear history
          </>
        )}
      </button>
    </SettingsRow>
  );
}
