import { useEffect, useState } from 'react';
import { Plus, ChevronDown } from 'lucide-react';
import { type Room, type SpaceInfo } from '@chickadee/shared';

import type { SpaceUser } from '../hooks/useSpacePresence';
import { useSetting } from '../hooks/useSetting';
import { useSelfUser } from '../hooks/useProfileSync';
import { store } from '../lib/settings';
import { useSidebarResize } from '../hooks/useSidebarResize';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { dragSidebar, toggleSidebarRail } from '../lib/panelLayout';
import { SpaceSwitcher } from './sidebar/SpaceSwitcher';
import { SpaceHome } from './sidebar/SpaceHome';
import { mayCreateRoom, reorderRoom } from '../lib/rooms';
import { useMayReorderRooms } from '../hooks/useRoomAuthority';
import { RoomRow } from './sidebar/RoomRow';
import { useRoomDrag } from '../hooks/useRoomDrag';
import { FriendRow } from './sidebar/FriendRow';
import { RoomContextMenu } from './sidebar/RoomContextMenu';

interface SidebarProps {
  rooms: Room[];
  onCreateRoom: () => void;
  onRoomSettings: (roomId: string) => void;
  users: SpaceUser[];

  // Space additions
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onSelectSpace: (id: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  onDeleteSpace: (id: string) => void;
  onSpaceSettings: (id: string) => void;
  onToggleSpaceLock?: (locked: boolean) => void;

  /** Stable userIds of peers who just arrived (drives the transient USERS-row highlight). */
  arrivedUserIds: Set<string>;
  /** Stable userIds of peers we've silenced (drives the compact avatar mute overlay). */
  mutedUserIds: Set<string>;
  /** Toggle silence for a peer by stable userId (compact avatar click). */
  onTogglePeerMute: (userId: string) => void;
  /** Start a P2P file transfer to a space member (USERS-row hover button). */
  onSendFile?: (userId: string) => void;
  /** OS files dropped onto a USERS row (multiple files = one batch). */
  onDropFiles?: (userId: string, files: File[]) => void;
  /** Stable userIds whose shared folder this client may browse. */
  browsableUserIds?: ReadonlySet<string>;
  /** Stable userIds this client can whisper; clicking their USERS row opens the thread. */
  whisperableUserIds?: ReadonlySet<string>;
  onWhisper?: (userId: string) => void;

  // Moderation (Space Owner / Room Moderator)
  /** Stable userId of the Space Owner (gold star), or null when unowned. */
  ownerUserId?: string | null;
  /** Stable userId of the current room's moderator (silver star), or null. Room-scoped —
   *  the client only knows the moderator of its own room. */
  moderatorUserId?: string | null;
  /** Open the moderation context menu for a USERS-list entry (right-click). */
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  /** Compact-dock slot at the foot of the card: toasts, the transfer tray and the live
   *  strip. A slot rather than threaded props, so the Sidebar stays free of any
   *  stage/spotlight knowledge. */
  footer?: React.ReactNode;
}

export function Sidebar({
  rooms,
  onCreateRoom,
  onRoomSettings,
  users,
  spaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onDeleteSpace,
  onSpaceSettings,
  onToggleSpaceLock,

  arrivedUserIds,
  mutedUserIds,
  onTogglePeerMute,
  onSendFile,
  onDropFiles,
  browsableUserIds,
  whisperableUserIds,
  onWhisper,
  ownerUserId,
  moderatorUserId,
  onUserContextMenu,
  footer,
}: SidebarProps): React.JSX.Element {
  // Our own entry in the room we are in.
  const self = useSelfUser();
  const [compact] = useSetting('compactMode');
  const [sidebarSide] = useSetting('sidebarSide');
  const [roomsCollapsed, setRoomsCollapsed] = useSetting('roomsSectionCollapsed');
  const [menu, setMenu] = useState<{ room: Room; x: number; y: number } | null>(null);
  // The live room, not the copy taken at right-click: the menu's switches flip while it stays open.
  const menuRoom = menu && rooms.find((r) => r.id === menu.room.id);
  // A room deleted under an open menu closes it.
  useEffect(() => {
    if (menu && !menuRoom) setMenu(null);
  }, [menu, menuRoom]);
  const [usersCollapsed, setUsersCollapsed] = useState(false);

  const activeSpace = spaces.find((s) => s.id === activeSpaceId);
  const mini = usePanelLayout((layout) => layout.rail);
  // The dock with a side panel draws the sidebar/panel splitter; the plain dock resizes by its window edge alone.
  const compactPanels = usePanelLayout((layout) => layout.compactPanels);

  // No rail without a Space: the Space picker is the whole sidebar there.
  const { navRef, handleResizeStart } = useSidebarResize(activeSpace != null, dragSidebar, sidebarSide === 'right' ? -1 : 1);

  const { draggingId, over, onPointerDown } = useRoomDrag(useMayReorderRooms() ? reorderRoom : undefined);

  const renderRoomRow = (r: Room): React.JSX.Element => (
    <RoomRow
      key={r.id}
      room={r}
      users={users}
      self={self}
      mutedUserIds={mutedUserIds}
      onTogglePeerMute={onTogglePeerMute}
      onUserContextMenu={onUserContextMenu}
      // Always opens: Room Settings is there for everyone.
      onContextMenu={(room, x, y) => setMenu({ room, x, y })}
      onRoomSettings={onRoomSettings}
      mini={mini}
      onDragStart={onPointerDown}
      dragging={draggingId === r.id}
      dropEdge={over?.id === r.id ? (over.after ? 'after' : 'before') : null}
    />
  );

  return (
    <nav className={`sidebar${mini ? ' sidebar--mini' : ''}`} ref={navRef}>
      <div className="sidebar__card">
        {activeSpace ? (
          <SpaceSwitcher
            mini={mini}
            onExpand={toggleSidebarRail}
            spaces={spaces}
            activeSpaceId={activeSpaceId}
            onSelectSpace={onSelectSpace}
            onCreateSpace={onCreateSpace}
            onJoinSpace={onJoinSpace}
            onDeleteSpace={onDeleteSpace}
            onSpaceSettings={onSpaceSettings}
            myUserId={store.getUserId()}
            onToggleSpaceLock={onToggleSpaceLock}
          />
        ) : (
          <SpaceHome
            spaces={spaces}
            myUserId={store.getUserId()}
            onSelectSpace={onSelectSpace}
            onCreateSpace={onCreateSpace}
            onJoinSpace={onJoinSpace}
            onSpaceSettings={onSpaceSettings}
            onDeleteSpace={onDeleteSpace}
          />
        )}

      {activeSpace && (
        <div className="edge-fade edge-fade--fill">
          <div className="sidebar__scroll edge-fade__scroll">
            <div className="sidebar__section-header">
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
                className="sidebar__section-create-btn"
                onClick={() => {
                  if (mayCreateRoom()) onCreateRoom();
                }}
                title="Create Room"
              >
                <Plus size={14} />
              </button>
            </div>
            {!roomsCollapsed && rooms.map(renderRoomRow)}

            <div className="sidebar__section-header sidebar__section-header--spaced">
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
                  role={u.id === ownerUserId ? 'owner' : u.id === moderatorUserId ? 'moderator' : null}
                  arrived={arrivedUserIds.has(u.id)}
                  onSendFile={onSendFile}
                  onDropFiles={onDropFiles}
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
          onRoomSettings={onRoomSettings}
        />
      )}

      {(!compact || compactPanels) && (
        <div
          className="resize-handle sidebar__resize-handle"
          onPointerDown={handleResizeStart}
          onDoubleClick={activeSpace ? toggleSidebarRail : undefined}
          title={activeSpace ? 'Drag to resize, double-click to toggle the mini sidebar' : 'Drag to resize sidebar'}
          role="separator"
          aria-orientation="vertical"
        />
      )}
    </nav>
  );
}
