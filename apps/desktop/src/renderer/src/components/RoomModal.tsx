import { useState } from 'react';
import { clampRoomUserLimit, sanitizeRoomFeatures, type Room, type RoomFeature } from '@chickadee/shared';
import { Modal } from './Modal';
import { MAX_ROOM_LABEL_LEN, ROOM_ICONS } from './RoomIcon';
import { RoomIconPicker } from './RoomIconPicker';
import { FEATURE_ROWS, userLimitOptions } from './roomSettings/RoomGeneralTab';
import { SelectRow } from './settings/SelectRow';
import { ToggleRow } from './settings/ToggleRow';

interface RoomModalProps {
  /** Returns why the room was refused, which keeps the dialog open, or null. */
  onSubmit: (draft: Pick<Room, 'label' | 'icon' | 'userLimit' | 'featuresOff'>) => string | null;
  onClose: () => void;
}

/** Create a room with a name, icon, user limit and feature switches. (Rooms are unified
 *  hybrid, audio + optional golden-ratio video, so there's no type picker.) An existing
 *  room is edited in Room Settings. */
export function RoomModal({ onSubmit, onClose }: RoomModalProps): React.JSX.Element {
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState(ROOM_ICONS[0]);
  const [userLimit, setUserLimit] = useState<number | undefined>(undefined);
  const [featuresOff, setFeaturesOff] = useState<RoomFeature[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);

  function submit(): void {
    const trimmed = label.trim();
    if (trimmed) {
      setRefusal(
        onSubmit({
          label: trimmed,
          icon,
          userLimit,
          featuresOff: featuresOff.length ? sanitizeRoomFeatures(featuresOff) : undefined,
        }),
      );
    }
  }

  return (
    <Modal title="Create a room" onClose={onClose} className="modal-panel--room">
      <div className="room-modal">
        <label className="field">
          <span>Room name</span>
          <input
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              setRefusal(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="e.g. Raid Night"
            autoFocus
            maxLength={MAX_ROOM_LABEL_LEN}
          />
          {refusal && <span className="field-error">{refusal}</span>}
        </label>

        <RoomIconPicker label={<span>Icon</span>} value={icon} onPick={setIcon} />

        <div className="room-modal__options">
          <SelectRow
            label="User limit"
            value={String(userLimit ?? 0)}
            onChange={(v) => setUserLimit(clampRoomUserLimit(Number(v)))}
            options={userLimitOptions(0, userLimit)}
          />
          {FEATURE_ROWS.map(({ feature, label }) => (
            <ToggleRow
              key={feature}
              label={label}
              value={!featuresOff.includes(feature)}
              onChange={(enabled) =>
                setFeaturesOff((off) => (enabled ? off.filter((f) => f !== feature) : [...off, feature]))
              }
            />
          ))}
        </div>

        <button className="btn btn--primary" onClick={submit} disabled={!label.trim()}>
          Create room
        </button>
      </div>
    </Modal>
  );
}
