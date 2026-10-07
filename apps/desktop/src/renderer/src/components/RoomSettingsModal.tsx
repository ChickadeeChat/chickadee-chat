import { useState } from 'react';
import { Shield, Sliders, Trash2 } from 'lucide-react';
import type { Room } from '@chickadee/shared';
import { ArmLabel } from './ArmLabel';
import { useArmThenConfirm } from '../hooks/useArmThenConfirm';
import { SettingsShell } from './settings/SettingsShell';
import { RoomGeneralTab } from './roomSettings/RoomGeneralTab';
import { deleteRoom, editRoom, lockRoom, setRoomFeature } from '../lib/rooms';
import { usePresence } from '../hooks/usePresence';
import { useRoomAuthority } from '../hooks/useRoomAuthority';
import { RoomModerationTab } from './roomSettings/RoomModerationTab';

type RoomTabId = 'general' | 'moderation';

const TAB_LABELS: Record<RoomTabId, string> = {
  general: 'General',
  moderation: 'Moderation',
};

interface RoomSettingsModalProps {
  room: Room;
  onClearChat: () => void;
  onClose: () => void;
}

export function RoomSettingsModal({
  room,
  onClearChat,
  onClose,
}: RoomSettingsModalProps): React.JSX.Element {
  // canManage: owner or the room's creator. canModerate: whether the Moderation tab exists at all.
  // canLock needs the room occupied.
  const { occupancy, canManage, canModerate, canLock, locked } = useRoomAuthority(room.id);
  const isLive = usePresence((s) => s.status === 'connected');
  const [activeTab, setActiveTab] = useState<RoomTabId>('general');
  const del = useArmThenConfirm();

  const tabs: { id: RoomTabId; icon: typeof Sliders }[] = [
    { id: 'general', icon: Sliders },
    // Every control on it needs moderation authority, so without it there is no tab at all.
    ...(canModerate ? [{ id: 'moderation' as const, icon: Shield }] : []),
  ];

  const sidebar = (
    <>
      <div className="settings-sidebar__nav">
        <div className="settings-sidebar__title settings-sidebar__title--name" title={room.label}>
          {room.label}
        </div>
        {tabs.map(({ id, icon: Icon }) => (
          <button
            key={id}
            className={`settings-sidebar__item${activeTab === id ? ' settings-sidebar__item--active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={15} />
            <span>{TAB_LABELS[id]}</span>
          </button>
        ))}
      </div>

      {canManage && (
        <div className="settings-sidebar__footer">
          <button
            type="button"
            className="btn btn--danger-soft btn--block"
            {...del.bind(() => {
              deleteRoom(room.id);
              onClose();
            })}
          >
            <ArmLabel armed={del.armed} icon={Trash2} confirm="Confirm delete?">
              Delete Room
            </ArmLabel>
          </button>
        </div>
      )}
    </>
  );

  return (
    <SettingsShell title={TAB_LABELS[activeTab]} onClose={onClose} sidebar={sidebar}>
      {activeTab === 'general' && (
        <RoomGeneralTab
          room={room}
          occupancy={occupancy}
          canManage={canManage}
          onUpdate={(patch) => editRoom(room.id, patch)}
          onToggleFeature={(feature, enabled) => setRoomFeature(room.id, feature, enabled)}
          onClearChat={onClearChat}
        />
      )}
      {activeTab === 'moderation' && (
        <RoomModerationTab canLock={canLock} isLive={isLive} locked={locked} onToggleLock={(next) => lockRoom(room.id, next)} />
      )}
    </SettingsShell>
  );
}
