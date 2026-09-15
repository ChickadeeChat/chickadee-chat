import { useState } from 'react';
import { Modal } from './Modal';
import { MAX_ROOM_LABEL_LEN, ROOM_ICONS } from './RoomIcon';
import { RoomIconPicker } from './RoomIconPicker';

interface RoomModalProps {
  onSubmit: (label: string, icon: string) => void;
  onClose: () => void;
}

/** Create a room: name input + SVG icon search picker. (Rooms are unified hybrid,
 *  audio + optional golden-ratio video, so there's no type picker.) An existing
 *  room is edited in Room Settings. */
export function RoomModal({ onSubmit, onClose }: RoomModalProps): React.JSX.Element {
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState(ROOM_ICONS[0]);

  function submit(): void {
    const trimmed = label.trim();
    if (trimmed) onSubmit(trimmed, icon);
  }

  return (
    <Modal title="Create a room" onClose={onClose}>
      <label className="field" style={{ marginBottom: 'var(--s-4)' }}>
        <span>Room name</span>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          placeholder="e.g. Raid Night"
          autoFocus
          maxLength={MAX_ROOM_LABEL_LEN}
        />
      </label>

      <RoomIconPicker label={<span>Icon</span>} value={icon} onPick={setIcon} />

      <button className="btn btn--primary" onClick={submit} disabled={!label.trim()}>
        Create room
      </button>
    </Modal>
  );
}
