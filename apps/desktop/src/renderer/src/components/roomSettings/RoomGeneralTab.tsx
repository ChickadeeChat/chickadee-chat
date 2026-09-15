import { useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import {
  MAX_PEERS_HYBRID,
  MIN_ROOM_USER_LIMIT,
  clampRoomUserLimit,
  sanitizeRoomFeatures,
  type Room,
  type RoomFeature,
} from '@chickadee/shared';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';
import { MAX_ROOM_LABEL_LEN } from '../RoomIcon';
import { RoomIconPicker } from '../RoomIconPicker';
import { SelectRow } from '../settings/SelectRow';
import { SettingsRow } from '../settings/SettingsRow';
import { SettingsSection } from '../settings/SettingsSection';
import { ToggleRow } from '../settings/ToggleRow';

export type RoomPatch = Partial<Pick<Room, 'label' | 'icon' | 'userLimit'>>;

const FEATURE_ROWS: { feature: RoomFeature; label: string; on: string; off: string }[] = [
  { feature: 'soundboard', label: 'Soundboard', on: 'Everyone inside can play sounds.', off: 'Nobody inside can play sounds, the Space Owner included.' },
  { feature: 'chat', label: 'Chat', on: 'Everyone inside can send messages.', off: 'Nobody inside can send messages, the Space Owner included.' },
  { feature: 'reactions', label: 'Reactions', on: 'Everyone inside can send reactions.', off: 'Nobody inside can send reactions, the Space Owner included.' },
];

interface RoomGeneralTabProps {
  room: Room;
  /** People inside right now, self included. */
  occupancy: number;
  canManage: boolean;
  onUpdate: (patch: RoomPatch) => void;
  onToggleFeature: (feature: RoomFeature, enabled: boolean) => void;
  onClearChat: () => void;
}

/** Room Settings → General: what the room is called, who it holds, what it allows, and this device's copy of its chat. */
export function RoomGeneralTab({
  room,
  occupancy,
  canManage,
  onUpdate,
  onToggleFeature,
  onClearChat,
}: RoomGeneralTabProps): React.JSX.Element {
  const [name, setName] = useState(room.label);
  const [clearArmed, setClearArmed] = useState(false);
  const { arm: armClear, cancel: cancelArmClear } = useDismissTimeout(() => setClearArmed(false));

  const userLimit = clampRoomUserLimit(room.userLimit);
  const featuresOff = sanitizeRoomFeatures(room.featuresOff);
  // Values below who is inside are not offered: the room would read 3/2 and remove nobody.
  const limits: number[] = [];
  for (let n = MIN_ROOM_USER_LIMIT; n < MAX_PEERS_HYBRID; n++) {
    if (n >= occupancy || n === userLimit) limits.push(n);
  }

  function commitName(): void {
    const trimmed = name.trim();
    if (!trimmed || trimmed === room.label) {
      setName(room.label);
      return;
    }
    setName(trimmed);
    onUpdate({ label: trimmed });
  }

  function handleClear(): void {
    if (!clearArmed) {
      setClearArmed(true);
      armClear(4000);
      return;
    }
    cancelArmClear();
    setClearArmed(false);
    onClearChat();
  }

  return (
    <>
      <SettingsSection id="room-section-identity" title="Identity" />

      {!canManage && (
        <SettingsRow
          label="Managed by the Space Owner"
          hint="Only the Space Owner or the member who created this room can change it."
        />
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)' }}>
        <label className="settings-row__label">
          <span>Room Name</span>
          <span className="hint">Everyone in the Space sees the new name.</span>
        </label>
        <input
          className="input"
          aria-label="Room name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === 'Enter' && commitName()}
          maxLength={MAX_ROOM_LABEL_LEN}
          disabled={!canManage}
          style={{ width: '220px' }}
        />
      </div>

      {canManage && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-2)', maxWidth: '420px' }}>
          <span className="settings-row__label">
            <span>Room Icon</span>
          </span>
          <RoomIconPicker value={room.icon} onPick={(icon) => onUpdate({ icon })} />
        </div>
      )}

      <hr className="settings-divider" />
      <SettingsSection id="room-section-capacity" title="Capacity" />

      <SelectRow
        label="User limit"
        hint="The most people who can be in this room at once, the Space Owner included."
        value={String(userLimit ?? 0)}
        onChange={(value) => onUpdate({ userLimit: clampRoomUserLimit(Number(value)) })}
        options={[
          { value: '0', label: 'No limit' },
          ...limits.map((n) => ({ value: String(n), label: `${n} people` })),
        ]}
        disabled={!canManage}
      />

      <hr className="settings-divider" />
      <SettingsSection id="room-section-features" title="Features" />

      {FEATURE_ROWS.map(({ feature, label, on, off }) => {
        const isOff = featuresOff.includes(feature);
        return (
          <ToggleRow
            key={feature}
            label={label}
            hint={isOff ? off : on}
            value={!isOff}
            onChange={(enabled) => onToggleFeature(feature, enabled)}
            disabled={!canManage}
          />
        );
      })}

      <hr className="settings-divider" />
      <SettingsSection id="room-section-device" title="This Device" />

      <SettingsRow
        label="Chat history"
        hint="Deletes this room's saved messages on this device. Other members keep their copies."
      >
        <button className={`seg-btn${clearArmed ? ' seg-btn--armed-danger' : ''}`} onClick={handleClear}>
          {clearArmed ? (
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
    </>
  );
}
