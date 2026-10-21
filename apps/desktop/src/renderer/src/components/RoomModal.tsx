import { useState } from 'react';
import { CircleAlert } from 'lucide-react';
import { ROOM_FEATURES, clampRoomUserLimit, withRoomFeature, type RoomFeature } from '@chickadee/shared';
import { ROOM_FEATURE_INFO } from '../lib/roomFeatures';
import { DOCK_ROOM_MODAL } from '../lib/overlays';
import { createRoom } from '../lib/rooms';
import { CustomSelect } from './CustomSelect';
import { Modal } from './Modal';
import { MAX_ROOM_LABEL_LEN, ROOM_ICONS } from './RoomIcon';
import { RoomIconPicker } from './RoomIconPicker';
import { userLimitOptions } from './roomSettings/RoomGeneralTab';
import { SettingsRow } from './settings/SettingsRow';
import { Toggle } from './settings/Toggle';

interface RoomModalProps {
  onClose: () => void;
}

/** Create a room with a name, icon, user limit and feature switches. (Rooms are unified
 *  hybrid, audio + optional golden-ratio video, so there's no type picker.) An existing
 *  room is edited in Room Settings. */
export function RoomModal({ onClose }: RoomModalProps): React.JSX.Element {
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState(ROOM_ICONS[0]);
  const [userLimit, setUserLimit] = useState<number | undefined>(undefined);
  const [featuresOff, setFeaturesOff] = useState<RoomFeature[] | undefined>(undefined);
  const [refusal, setRefusal] = useState<string | null>(null);

  function submit(): void {
    const trimmed = label.trim();
    if (!trimmed) return;
    // A taken name keeps the dialog open with the reason; a quota refusal has already toasted.
    if (createRoom({ label: trimmed, icon, userLimit, featuresOff }) === 'taken') setRefusal('A room with that name already exists.');
    else onClose();
  }

  return (
    <Modal title="Create a room" onClose={onClose} className="modal-panel--room" dockWidth={DOCK_ROOM_MODAL}>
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
          {refusal && <span className="field-error"><CircleAlert size={12} className="danger-mark" aria-hidden />{refusal}</span>}
        </label>

        <RoomIconPicker label={<span>Icon</span>} value={icon} onPick={setIcon} />

        <div className="room-modal__options">
          <SettingsRow label="User limit">
            <CustomSelect
              value={String(userLimit ?? 0)}
              onChange={(v) => setUserLimit(clampRoomUserLimit(Number(v)))}
              options={userLimitOptions(0, userLimit)}
              className="settings-select"
            />
          </SettingsRow>
          {ROOM_FEATURES.map((feature) => {
            const on = !featuresOff?.includes(feature);
            return (
              <SettingsRow key={feature} label={ROOM_FEATURE_INFO[feature].label}>
                <Toggle on={on} onClick={() => setFeaturesOff((off) => withRoomFeature(off, feature, !on))} />
              </SettingsRow>
            );
          })}
        </div>

        <button className="btn btn--primary" onClick={submit} disabled={!label.trim()}>
          Create room
        </button>
      </div>
    </Modal>
  );
}
