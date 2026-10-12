import { SettingsCard } from '../settings/SettingsCard';
import { SettingsRow } from '../settings/SettingsRow';
import { Toggle } from '../settings/Toggle';

interface RoomModerationTabProps {
  /** Connected, with authority over this room, and the room is occupied. */
  canLock: boolean;
  isLive: boolean;
  locked: boolean;
  onToggleLock: (locked: boolean) => void;
}

/**
 * Room Settings → Moderation: the LIVE lock, which exists only while the room is
 * occupied and lifts when it empties. A disabled SettingsRow takes no pointer
 * events, so the row states why in its own hint.
 */
export function RoomModerationTab({ canLock, isLive, locked, onToggleLock }: RoomModerationTabProps): React.JSX.Element {
  return (
    <>
      <SettingsCard id="room-section-access" title="Access" wide>
        <SettingsRow
          label="Lock room"
          hint={
            !isLive
              ? 'Connect to this Space to lock or unlock rooms.'
              : !canLock
                ? 'Nobody is inside. A lock only applies while people are in the room.'
                : locked
                  ? 'Nobody new can join. Anyone who drops out can reconnect, and the lock lifts when everyone leaves.'
                  : 'Stops new people joining until everyone has left.'
          }
          disabled={!canLock}
        >
          <Toggle on={locked} onClick={() => onToggleLock(!locked)} />
        </SettingsRow>
      </SettingsCard>
    </>
  );
}
