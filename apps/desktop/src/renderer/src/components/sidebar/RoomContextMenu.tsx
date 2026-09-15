import { useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, Lock, LockOpen, MessageSquare, Music, Settings, Smile, Trash2 } from 'lucide-react';
import { ROOM_FEATURES, sanitizeRoomFeatures, type Room, type RoomFeature } from '@chickadee/shared';
import { ContextMenu } from '../ContextMenu';
import { useDismissTimeout } from '../../hooks/useDismissTimeout';

const FEATURE_ITEMS: Record<RoomFeature, { label: string; icon: LucideIcon }> = {
  soundboard: { label: 'Soundboard', icon: Music },
  chat: { label: 'Chat', icon: MessageSquare },
  reactions: { label: 'Reactions', icon: Smile },
};

interface RoomContextMenuProps {
  menu: { room: Room; x: number; y: number };
  onClose: () => void;
  onRoomSettings: (roomId: string) => void;
  onDeleteRoom: (id: string) => void;
  /** Room governance: whether the local user may change or delete this room
   *  (owner: any room; member: only the one they created). */
  canManage?: boolean;
  /** Whether the local user may lock/unlock this room (owner anywhere; the room's moderator for their own room). */
  canLock?: boolean;
  /** Whether this room is currently locked to new entrants. */
  locked?: boolean;
  onToggleLock?: (roomId: string, locked: boolean) => void;
  onToggleFeature?: (roomId: string, feature: RoomFeature, enabled: boolean) => void;
}

/** Right-click context menu for a room row: Room Settings for everyone, then Lock–Unlock / feature switches / Delete, each shown only when authorized. */
export function RoomContextMenu({
  menu,
  onClose,
  onRoomSettings,
  onDeleteRoom,
  canManage = false,
  canLock = false,
  locked = false,
  onToggleLock,
  onToggleFeature,
}: RoomContextMenuProps): React.JSX.Element {
  const featuresOff = sanitizeRoomFeatures(menu.room.featuresOff);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const { arm: armDelete, cancel: cancelArmDelete } = useDismissTimeout(() => setDeleteArmed(false));

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose}>
      <>
        <button
          className="menu-item"
          onClick={() => {
            onRoomSettings(menu.room.id);
            onClose();
          }}
        >
          <Settings size={14} />
          Room Settings
        </button>
        {canLock && onToggleLock && (
          <button
            className="menu-item"
            onClick={() => {
              onToggleLock(menu.room.id, !locked);
              onClose();
            }}
          >
            {locked ? <LockOpen size={14} /> : <Lock size={14} />}
            {locked ? 'Unlock room' : 'Lock room'}
          </button>
        )}
        {canManage && onToggleFeature && <hr className="ctx-menu__divider" />}
        {canManage &&
          onToggleFeature &&
          ROOM_FEATURES.map((feature) => {
            const { label, icon: Icon } = FEATURE_ITEMS[feature];
            const on = !featuresOff.includes(feature);
            return (
              // Stays open, unlike the actions: the switch shows the change in
              // place, and a second feature is one more click, not another right-click.
              <button
                key={feature}
                className="menu-item"
                role="menuitemcheckbox"
                aria-checked={on}
                onClick={() => onToggleFeature(menu.room.id, feature, !on)}
              >
                <Icon size={14} />
                {label}
                <span className={`switch menu-item__switch${on ? ' switch--on' : ''}`} aria-hidden="true">
                  <span className="switch__knob" />
                </span>
              </button>
            );
          })}
        {canManage && <hr className="ctx-menu__divider" />}
        {canManage && (
          <button
            className={`menu-item menu-item--danger${deleteArmed ? ' menu-item--armed-danger' : ''}`}
            onClick={() => {
              if (deleteArmed) {
                cancelArmDelete();
                onClose();
                onDeleteRoom(menu.room.id);
              } else {
                setDeleteArmed(true);
                armDelete(4000);
              }
            }}
          >
            {deleteArmed ? (
              <>
                <AlertTriangle size={14} />
                Confirm delete?
              </>
            ) : (
              <>
                <Trash2 size={14} />
                Delete room
              </>
            )}
          </button>
        )}
      </>
    </ContextMenu>
  );
}
