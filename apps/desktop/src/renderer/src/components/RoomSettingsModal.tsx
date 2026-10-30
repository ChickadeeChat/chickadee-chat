import { useState } from 'react';
import { Shield, Sliders, Trash2 } from 'lucide-react';
import type { SpaceRoom } from '@chickadee/shared';
import { ConfirmButton } from './ConfirmButton';
import { SettingsShell, type NavTab } from './settings/SettingsShell';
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
  room: SpaceRoom;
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

  const tabs: NavTab<RoomTabId>[] = [
    { id: 'general', label: TAB_LABELS.general, icon: Sliders },
    // Every control on it needs moderation authority, so without it there is no tab at all.
    ...(canModerate ? [{ id: 'moderation' as const, label: TAB_LABELS.moderation, icon: Shield }] : []),
  ];

  return (
    <SettingsShell
      nav={[{ title: room.label, tabs }]}
      active={activeTab}
      onSelect={setActiveTab}
      onClose={onClose}
      footer={
        canManage && (
          <ConfirmButton
            type="button"
            className="btn btn--danger-soft btn--block"
            icon={Trash2}
            iconSize={16}
            confirmLabel="Confirm delete?"
            onConfirm={() => {
              deleteRoom(room.id);
              onClose();
            }}
          >
            Delete Room
          </ConfirmButton>
        )
      }
    >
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
