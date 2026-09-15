import { useState } from 'react';
import { AlertTriangle, Shield, Sliders, Trash2 } from 'lucide-react';
import type { Room, RoomFeature } from '@chickadee/shared';
import { useDismissTimeout } from '../hooks/useDismissTimeout';
import { SettingsShell } from './settings/SettingsShell';
import { RoomGeneralTab, type RoomPatch } from './roomSettings/RoomGeneralTab';
import { RoomModerationTab } from './roomSettings/RoomModerationTab';

type RoomTabId = 'general' | 'moderation';

const TAB_LABELS: Record<RoomTabId, string> = {
  general: 'General',
  moderation: 'Moderation',
};

interface RoomSettingsModalProps {
  room: Room;
  /** People inside right now, self included. */
  occupancy: number;
  /** Owner or the room's creator: name, icon, user limit, features and delete. */
  canManage: boolean;
  /** Owner, or this room's moderator: whether the Moderation tab exists at all. */
  canModerate: boolean;
  /** The live lock is actionable right now, which needs the room to be occupied. */
  canLock: boolean;
  isLive: boolean;
  locked: boolean;
  onUpdate: (patch: RoomPatch) => void;
  onToggleLock: (locked: boolean) => void;
  onToggleFeature: (feature: RoomFeature, enabled: boolean) => void;
  onClearChat: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function RoomSettingsModal({
  room,
  occupancy,
  canManage,
  canModerate,
  canLock,
  isLive,
  locked,
  onUpdate,
  onToggleLock,
  onToggleFeature,
  onClearChat,
  onDelete,
  onClose,
}: RoomSettingsModalProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<RoomTabId>('general');
  const [deleteArmed, setDeleteArmed] = useState(false);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));

  function handleDeleteClick(): void {
    if (deleteArmed) {
      cancelArmDelete();
      setDeleteArmed(false);
      onDelete();
      onClose();
    } else {
      setDeleteArmed(true);
      armDelete(4000);
    }
  }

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
          <button type="button" className="btn btn--danger btn--block" onClick={handleDeleteClick}>
            {deleteArmed ? (
              <>
                <AlertTriangle size={14} />
                <span>Confirm delete?</span>
              </>
            ) : (
              <>
                <Trash2 size={14} />
                <span>Delete Room</span>
              </>
            )}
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
          onUpdate={onUpdate}
          onToggleFeature={onToggleFeature}
          onClearChat={onClearChat}
        />
      )}
      {activeTab === 'moderation' && (
        <RoomModerationTab canLock={canLock} isLive={isLive} locked={locked} onToggleLock={onToggleLock} />
      )}
    </SettingsShell>
  );
}
