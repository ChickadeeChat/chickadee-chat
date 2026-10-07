import { Lock, LockOpen, Settings, Trash2 } from 'lucide-react';
import { ROOM_FEATURES, type Room } from '@chickadee/shared';
import { ContextMenu, MenuSwitchItem } from '../ContextMenu';
import { ArmLabel } from '../ArmLabel';
import { useArmThenConfirm } from '../../hooks/useArmThenConfirm';
import { ROOM_FEATURE_INFO } from '../../lib/roomFeatures';
import { deleteRoom, lockRoom, setRoomFeature } from '../../lib/rooms';
import { useRoomAuthority } from '../../hooks/useRoomAuthority';

interface RoomContextMenuProps {
  menu: { room: Room; x: number; y: number };
  onClose: () => void;
  onRoomSettings: (roomId: string) => void;
}

/** Right-click context menu for a room row: Room Settings for everyone, then Lock–Unlock / feature switches / Delete, each shown only when authorized. */
export function RoomContextMenu({
  menu,
  onClose,
  onRoomSettings,
}: RoomContextMenuProps): React.JSX.Element {
  const { canManage, canLock, locked } = useRoomAuthority(menu.room.id);
  const featuresOff = menu.room.featuresOff ?? [];
  const del = useArmThenConfirm();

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
        {canLock && (
          <button
            className="menu-item"
            onClick={() => {
              lockRoom(menu.room.id, !locked);
              onClose();
            }}
          >
            {locked ? <LockOpen size={14} /> : <Lock size={14} />}
            {locked ? 'Unlock room' : 'Lock room'}
          </button>
        )}
        {canManage && <hr className="ctx-menu__divider" />}
        {canManage &&
          ROOM_FEATURES.map((feature) => {
            const { label, icon } = ROOM_FEATURE_INFO[feature];
            const on = !featuresOff.includes(feature);
            return (
              <MenuSwitchItem
                key={feature}
                icon={icon}
                label={label}
                on={on}
                onToggle={() => setRoomFeature(menu.room.id, feature, !on)}
              />
            );
          })}
        {canManage && <hr className="ctx-menu__divider" />}
        {canManage && (
          <button
            className="menu-item menu-item--danger"
            {...del.bind(() => {
              onClose();
              deleteRoom(menu.room.id);
            })}
          >
            <ArmLabel armed={del.armed} icon={Trash2} confirm="Confirm delete?">
              Delete room
            </ArmLabel>
          </button>
        )}
      </>
    </ContextMenu>
  );
}
