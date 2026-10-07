import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { formatBytes } from '../../webrtc/fileTransferPolicy';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import { ArmLabel } from '../ArmLabel';
import { SettingsRow } from './SettingsRow';
import { ROWS } from './settingsRows';

/**
 * "X across N rooms" + a confirmed clear.
 *
 * Reads the stored size straight off the bridge — nothing else here shares it —
 * but the clear also has to empty the live buffer `useChat` owns, so that
 * half comes down as `onCleared` rather than being reached for from here.
 */
export function ChatHistoryRow({
  disabled,
  onCleared,
}: {
  disabled: boolean;
  onCleared: () => void;
}): React.JSX.Element {
  const [stats, setStats] = useState<{ bytes: number; rooms: number } | null>(null);
  const clear = useArmThenConfirm();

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
    onCleared();
    void window.chickadee?.chatHistory?.clear().then(refresh);
  }

  const empty = !stats || stats.rooms === 0;

  return (
    <SettingsRow
      row={ROWS.savedMessages}
      hint={
        empty
          ? 'Nothing saved yet.'
          : `${formatBytes(stats.bytes)} across ${stats.rooms} room${stats.rooms === 1 ? '' : 's'}.`
      }
    >
      <button
        className="seg-btn"
        {...clear.bind(handleClear)}
        disabled={empty}
        title={clear.armed ? undefined : 'Delete every saved room log from this device.'}
      >
        <ArmLabel armed={clear.armed} icon={Trash2} size={13} confirm="Confirm clear?">
          Clear history
        </ArmLabel>
      </button>
    </SettingsRow>
  );
}
