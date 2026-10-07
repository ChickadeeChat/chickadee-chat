import { useState } from 'react';
import { Plus, ChevronDown } from 'lucide-react';
import { type Room, type RoomFeature, type SpaceInfo } from '@chickadee/shared';

import type { SpaceUser } from '../hooks/useSpacePresence';
import { useSetting } from '../hooks/useSetting';
import { useSelfColor } from '../hooks/useProfileSync';
import { store } from '../lib/settings';
import { useSidebarResize } from '../hooks/useSidebarResize';
import { usePanelLayout } from '../hooks/usePanelLayout';
import { dragSidebar, toggleSidebarRail } from '../lib/panelLayout';
import { SpaceSwitcher } from './sidebar/SpaceSwitcher';
import type { RoomRefusal } from '../lib/currentRoom';
import { RoomRow } from './sidebar/RoomRow';
import { useRoomDrag } from '../hooks/useRoomDrag';
import { FriendRow } from './sidebar/FriendRow';
import { SidebarSelf } from './sidebar/SidebarSelf';
import { RoomContextMenu } from './sidebar/RoomContextMenu';

interface SidebarProps {
  rooms: Room[];
  currentRoomId: string | null;
  /** Reports a refusal back, so the row can flash what refused it. */
  onSelectRoom: (id: string) => RoomRefusal | undefined;
  onCreateRoom: () => void;
  onRoomSettings: (roomId: string) => void;
  onDeleteRoom: (id: string) => void;
  /** Room governance: whether the local user may edit/delete this room
   *  (owner: all rooms; member: only the one they created). */
  canManageRoom: (room: Room) => boolean;
  /** Live lock authority, shared with Room Settings so the two can't disagree. */
  canLockRoom: (roomId: string) => boolean;
  users: SpaceUser[];
  online: boolean;
  onOpenSettings: () => void;

  // Space additions
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onSelectSpace: (id: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  onDeleteSpace: (id: string) => void;
  onSpaceSettings: (id: string) => void;
  onToggleSpaceLock?: (locked: boolean) => void;

  micEnabled: boolean;
  hasMic: boolean;
  onToggleMic: () => void;
  deafened: boolean;
  onToggleDeafen: () => void;
  /** Stable userIds of peers who just arrived (drives the transient USERS-row highlight). */
  arrivedUserIds: Set<string>;
  /** Stable userIds of peers we've silenced (drives the compact avatar mute overlay). */
  mutedUserIds: Set<string>;
  /** Toggle silence for a peer by stable userId (compact avatar click). */
  onTogglePeerMute: (userId: string) => void;
  /** Leave the current room (compact Leave mini-button). */
  onLeaveRoom: () => void;
  /** Start a P2P file transfer to a space member (USERS-row hover button). */
  onSendFile?: (userId: string) => void;
  /** OS files dropped onto a USERS row (multiple files = one batch). */
  onDropFiles?: (userId: string, files: File[]) => void;
  /** Stable userIds whose shared folder this client may browse. */
  browsableUserIds?: ReadonlySet<string>;
  onBrowseFolder?: (userId: string, name: string) => void;
  /** Stable userIds this client can whisper; clicking their USERS row opens the thread. */
  whisperableUserIds?: ReadonlySet<string>;
  onWhisper?: (userId: string) => void;

  // Moderation (Space Owner / Room Moderator)
  /** Stable userId of the Space Owner (gold star), or null when unowned. */
  ownerUserId?: string | null;
  /** Stable userId of the current room's moderator (silver star), or null. Room-scoped —
   *  the client only knows the moderator of its own room. */
  moderatorUserId?: string | null;
  /** Whether the local user owns the active Space. */
  amOwner?: boolean;
  /** Drops room `id` before `beforeId` (null = end). Owner only, while connected. */
  onReorderRooms?: (id: string, beforeId: string | null) => void;
  /** Bare ids of rooms currently locked to new entrants. */
  lockedRoomIds?: string[];
  /** Lock/unlock a room (owner any active room; moderator their own). */
  onToggleRoomLock?: (roomId: string, locked: boolean) => void;
  /** Saved room settings, so they take the same authority as the room's name. */
  onToggleRoomFeature?: (roomId: string, feature: RoomFeature, enabled: boolean) => void;
  /** Open the moderation context menu for a USERS-list entry (right-click). */
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  /** Compact-dock slot above the self card: toasts, the transfer tray and the live
   *  strip. A slot rather than threaded props, so the Sidebar stays free of any
   *  stage/spotlight knowledge. */
  footer?: React.ReactNode;
}

export function Sidebar({
  rooms,
  currentRoomId,
  onSelectRoom,
  onCreateRoom,
  onRoomSettings,
  onDeleteRoom,
  canManageRoom,
  canLockRoom,
  users,
  online,
  onOpenSettings,

  spaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onDeleteSpace,
  onSpaceSettings,
  onToggleSpaceLock,

  micEnabled,
  hasMic,
  onToggleMic,
  deafened,
  onToggleDeafen,
  arrivedUserIds,
  mutedUserIds,
  onTogglePeerMute,
  onLeaveRoom,
  onSendFile,
  onDropFiles,
  browsableUserIds,
  onBrowseFolder,
  whisperableUserIds,
  onWhisper,
  ownerUserId,
  moderatorUserId,
  amOwner = false,
  onReorderRooms,
  lockedRoomIds,
  onToggleRoomLock,
  onToggleRoomFeature,
  onUserContextMenu,
  footer,
}: SidebarProps): React.JSX.Element {
  // Our own entry in the room we are in.
  const [selfName] = useSetting('displayName');
  const selfInitial = selfName.trim().charAt(0).toUpperCase() || 'Y';
  const selfColor = useSelfColor();
  const [selfAvatarUrl] = useSetting('avatarDataUrl');
  const [selfStatus] = useSetting('status');
  const [compact] = useSetting('compactMode');
  const [roomsCollapsed, setRoomsCollapsed] = useSetting('roomsSectionCollapsed');
  const [menu, setMenu] = useState<{ room: Room; x: number; y: number } | null>(null);
  // The live room, not the copy taken at right-click: the menu's switches flip while it stays open.
  const menuRoom = menu && (rooms.find((r) => r.id === menu.room.id) ?? menu.room);
  const [usersCollapsed, setUsersCollapsed] = useState(false);

  const activeSpace = spaces.find((s) => s.id === activeSpaceId);
  const mini = usePanelLayout((layout) => layout.rail);
  // The dock with a side panel draws the sidebar/panel splitter; the plain dock resizes by its window edge alone.
  const compactPanels = usePanelLayout((layout) => layout.compactPanels);

  // No rail without a Space: the Space picker is the whole sidebar there.
  const { navRef, handleResizeStart } = useSidebarResize(activeSpace != null, dragSidebar);

  const { draggingId, over, onPointerDown } = useRoomDrag(onReorderRooms);

  const renderRoomRow = (r: Room): React.JSX.Element => (
    <RoomRow
      key={r.id}
      room={r}
      currentRoomId={currentRoomId}
      users={users}
      selfName={selfName}
      selfInitial={selfInitial}
      selfColor={selfColor}
      selfStatus={selfStatus}
      selfAvatarUrl={selfAvatarUrl}
      mutedUserIds={mutedUserIds}
      onTogglePeerMute={onTogglePeerMute}
      onUserContextMenu={onUserContextMenu}
      onSelectRoom={onSelectRoom}
      // Always opens: Room Settings is there for everyone.
      onContextMenu={(room, x, y) => setMenu({ room, x, y })}
      onRoomSettings={onRoomSettings}
      locked={lockedRoomIds?.includes(r.id) ?? false}
      mini={mini}
      onDragStart={onPointerDown}
      dragging={draggingId === r.id}
      dropEdge={over?.id === r.id ? (over.after ? 'after' : 'before') : null}
    />
  );

  return (
    <nav className={`sidebar${mini ? ' sidebar--mini' : ''}`} ref={navRef}>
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

      <div className="sidebar__scroll">
        {activeSpace && (
          <>
            <div
              className="sidebar__section-header"
              onClick={() => setRoomsCollapsed(!roomsCollapsed)}
              title={roomsCollapsed ? 'Expand rooms' : 'Collapse rooms'}
              role="button"
              tabIndex={0}
            >
              <ChevronDown
                size={12}
                className={`sidebar__section-chevron${roomsCollapsed ? ' sidebar__section-chevron--collapsed' : ''}`}
              />
              {!mini && <span>ROOMS</span>}
              <div style={{ flex: 1 }} />
              <button
                className="sidebar__section-create-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onCreateRoom();
                }}
                title="Create Room"
              >
                <Plus size={14} />
              </button>
            </div>
            {!roomsCollapsed && rooms.map(renderRoomRow)}

            <div
              className="sidebar__section-header sidebar__section-header--spaced"
              onClick={() => setUsersCollapsed(!usersCollapsed)}
              title={usersCollapsed ? 'Expand users' : 'Collapse users'}
              role="button"
              tabIndex={0}
            >
              <ChevronDown
                size={12}
                className={`sidebar__section-chevron${usersCollapsed ? ' sidebar__section-chevron--collapsed' : ''}`}
              />
              {!mini && <span>USERS</span>}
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
                  onBrowseFolder={onBrowseFolder}
                  onWhisper={whisperableUserIds?.has(u.id) ? onWhisper : undefined}
                  onContextMenu={onUserContextMenu}
                />
              ))}
          </>
        )}
      </div>

      {footer}

      <SidebarSelf
        online={online}
        onOpenSettings={onOpenSettings}
        micEnabled={micEnabled}
        hasMic={hasMic}
        onToggleMic={onToggleMic}
        deafened={deafened}
        onToggleDeafen={onToggleDeafen}
        inRoom={currentRoomId !== null}
        onLeaveRoom={onLeaveRoom}
        isOwner={amOwner}
      />

      {menu && menuRoom && (
        <RoomContextMenu
          menu={{ room: menuRoom, x: menu.x, y: menu.y }}
          onClose={() => setMenu(null)}
          onRoomSettings={onRoomSettings}
          onDeleteRoom={onDeleteRoom}
          canManage={canManageRoom(menuRoom)}
          canLock={canLockRoom(menuRoom.id)}
          locked={lockedRoomIds?.includes(menuRoom.id) ?? false}
          onToggleLock={onToggleRoomLock}
          onToggleFeature={onToggleRoomFeature}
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
