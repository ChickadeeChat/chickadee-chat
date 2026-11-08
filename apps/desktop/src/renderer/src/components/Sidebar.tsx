import { useEffect, useState } from 'react';
import { Plus, ChevronDown } from 'lucide-react';
import { type SpaceRoom } from '@chickadee/shared';

import type { SpaceUser } from '../hooks/useSpacePresence';
import { useSetting } from '../hooks/useSetting';
import { useSelfUser } from '../hooks/useProfileSync';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { startSidebarDrag, toggleSidebarRail } from '../lib/panelLayout';
import { SpaceSwitcher } from './sidebar/SpaceSwitcher';
import { SpaceHome } from './sidebar/SpaceHome';
import { openModal } from '../lib/modals';
import { mayCreateRoom, reorderRoom } from '../lib/rooms';
import { useActiveSpace, useMayReorderRooms } from '../hooks/useRoomAuthority';
import { RoomRow } from './sidebar/RoomRow';
import { useRowDrag } from '../hooks/useRowDrag';
import { FriendRow } from './sidebar/FriendRow';
import { RoomContextMenu } from './sidebar/RoomContextMenu';

interface SidebarProps {
  rooms: SpaceRoom[];
  users: SpaceUser[];

  /** Stable userIds of peers who just arrived (drives the transient USERS-row highlight). */
  arrivedUserIds: Set<string>;
  /** Start a P2P file transfer to a space member (USERS-row hover button). */
  onSendFile?: (userId: string) => void;
  /** OS files dropped onto a USERS row (multiple files = one batch). */
  onDropFiles?: (userId: string, files: File[]) => void;
  /** Stable userIds whose shared folder this client may browse. */
  browsableUserIds?: ReadonlySet<string>;
  /** Stable userIds a direct link may open to; the file buttons and drops are offered to these alone. */
  linkableUserIds?: ReadonlySet<string>;
  /** Stable userIds this client can whisper; clicking their USERS row opens the thread. */
  whisperableUserIds?: ReadonlySet<string>;
  onWhisper?: (userId: string) => void;

  /** Open the moderation context menu for a USERS-list entry (right-click). */
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  onToggleSelfMute?: () => void;
  /** Compact-dock slot at the foot of the card: toasts, the transfer tray and the live
   *  strip. A slot rather than threaded props, so the Sidebar stays free of any
   *  stage/spotlight knowledge. */
  footer?: React.ReactNode;
}

export function Sidebar({
  rooms,
  users,
  arrivedUserIds,
  onSendFile,
  onDropFiles,
  browsableUserIds,
  linkableUserIds,
  whisperableUserIds,
  onWhisper,
  onUserContextMenu,
  onToggleSelfMute,
  footer,
}: SidebarProps): React.JSX.Element {
  // Our own entry in the room we are in.
  const self = useSelfUser();
  const [compact] = useSetting('compactMode');
  const [roomsCollapsed, setRoomsCollapsed] = useSetting('roomsSectionCollapsed');
  const [menu, setMenu] = useState<{ room: SpaceRoom; x: number; y: number } | null>(null);
  // The live room, not the copy taken at right-click: the menu's switches flip while it stays open.
  const menuRoom = menu && rooms.find((r) => r.id === menu.room.id);
  // A room deleted under an open menu closes it.
  useEffect(() => {
    if (menu && !menuRoom) setMenu(null);
  }, [menu, menuRoom]);
  const [usersCollapsed, setUsersCollapsed] = useState(false);

  const { space: activeSpace } = useActiveSpace();
  const mini = usePanelLayout((layout) => layout.rail);
  // The dock with a side panel draws the sidebar/panel splitter; the plain dock resizes by its window edge alone.
  const compactPanels = usePanelLayout((layout) => layout.compactPanels);

  const { draggingId, over, onPointerDown } = useRowDrag('data-room-id', useMayReorderRooms() ? reorderRoom : undefined);

  const renderRoomRow = (r: SpaceRoom): React.JSX.Element => (
    <RoomRow
      key={r.id}
      room={r}
      users={users}
      self={self}
      onUserContextMenu={onUserContextMenu}
      onToggleSelfMute={onToggleSelfMute}
      // Always opens: SpaceRoom Settings is there for everyone.
      onContextMenu={(room, x, y) => setMenu({ room, x, y })}
      mini={mini}
      onDragStart={onPointerDown}
      dragging={draggingId === r.id}
      dropEdge={over?.id === r.id ? (over.after ? 'after' : 'before') : null}
    />
  );

  return (
    <nav className={`sidebar${mini ? ' sidebar--mini' : ''}`}>
      <div className="sidebar__card bento-tile">
        {activeSpace ? (
          <SpaceSwitcher mini={mini} onExpand={toggleSidebarRail} />
        ) : (
          <SpaceHome />
        )}

      {activeSpace && (
        <div className="scroll-host scroll-host--fill">
          <div className="sidebar__scroll">
            <div className="section-label sidebar__section-header">
              <button
                type="button"
                className="sidebar__section-toggle"
                onClick={() => setRoomsCollapsed(!roomsCollapsed)}
                title={roomsCollapsed ? 'Expand rooms' : 'Collapse rooms'}
                aria-expanded={!roomsCollapsed}
              >
                <ChevronDown
                  size={12}
                  className={`sidebar__section-chevron${roomsCollapsed ? ' sidebar__section-chevron--collapsed' : ''}`}
                />
                {!mini && <span>Rooms</span>}
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  if (mayCreateRoom()) openModal({ kind: 'createRoom' });
                }}
                title="Create Room"
              >
                <Plus size={14} />
              </button>
            </div>
            {!roomsCollapsed && rooms.map(renderRoomRow)}

            <div className="section-label sidebar__section-header sidebar__section-header--spaced">
              <button
                type="button"
                className="sidebar__section-toggle"
                onClick={() => setUsersCollapsed(!usersCollapsed)}
                title={usersCollapsed ? 'Expand users' : 'Collapse users'}
                aria-expanded={!usersCollapsed}
              >
                <ChevronDown
                  size={12}
                  className={`sidebar__section-chevron${usersCollapsed ? ' sidebar__section-chevron--collapsed' : ''}`}
                />
                {!mini && <span>Users</span>}
              </button>
            </div>
            {!usersCollapsed &&
              users.map((u) => (
                <FriendRow
                  key={u.id}
                  user={u}
                  arrived={arrivedUserIds.has(u.id)}
                  onSendFile={linkableUserIds?.has(u.id) ? onSendFile : undefined}
                  onDropFiles={linkableUserIds?.has(u.id) ? onDropFiles : undefined}
                  canBrowse={browsableUserIds?.has(u.id) ?? false}
                  onWhisper={whisperableUserIds?.has(u.id) ? onWhisper : undefined}
                  onContextMenu={onUserContextMenu}
                />
              ))}
          </div>
        </div>
      )}

      {footer}
      </div>

      {menu && menuRoom && (
        <RoomContextMenu
          menu={{ room: menuRoom, x: menu.x, y: menu.y }}
          onClose={() => setMenu(null)}
        />
      )}

      {(!compact || compactPanels) && (
        <div
          className="resize-handle sidebar__resize-handle"
          onPointerDown={startSidebarDrag}
          onDoubleClick={activeSpace ? toggleSidebarRail : undefined}
          title={activeSpace ? 'Drag to resize, double-click to toggle the mini sidebar' : 'Drag to resize sidebar'}
          role="separator"
          aria-orientation="vertical"
        />
      )}
    </nav>
  );
}
