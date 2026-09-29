import { useState } from 'react';
import { Plus, ChevronDown } from 'lucide-react';
import {
  type CustomStatus,
  type PresenceStatus,
  type Room,
  type RoomFeature,
  type SpaceInfo,
} from '@chickadee/shared';

import type { SpaceUser } from '../hooks/useSpacePresence';
import { useSetting } from '../hooks/useSetting';
import { useSidebarResize } from '../hooks/useSidebarResize';
import type { SidebarDrag } from '../lib/sidePanels';
import { SpaceSwitcher } from './sidebar/SpaceSwitcher';
import { RoomRow, type RoomRefusal } from './sidebar/RoomRow';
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
  /** Local stable userId — drives per-space owner checks in the switcher
   *  ("Leave Space" vs "Delete Space" labels). */
  myUserId: string;
  users: SpaceUser[];
  selfName: string;
  selfColor: string;
  selfAvatarUrl?: string | null;
  online: boolean;
  onOpenSettings: () => void;
  selfStatus: PresenceStatus;
  onChangeStatus: (status: PresenceStatus) => void;
  customStatus: CustomStatus | null;
  customStatusExpiresAt: number | null;
  recentStatuses: CustomStatus[];
  onRemoveRecentStatus: (status: CustomStatus) => void;
  onApplyCustomStatus: (status: CustomStatus | null, expiresAt: number | null) => void;

  // Space additions
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onSelectSpace: (id: string) => void;
  onCreateSpace: () => void;
  onJoinSpace: () => void;
  onDeleteSpace: (id: string) => void;
  onSpaceSettings: (id: string) => void;
  /** Whether the active space is currently locked. */
  spaceLocked?: boolean;
  onToggleSpaceLock?: (locked: boolean) => void;

  /** Hide the space banner image and show a shorter, text-only header instead. */
  hideSpaceBanner: boolean;

  // Compact (sidebar-only dock) mode
  compact: boolean;
  /** Compact + panels sub-mode (dock also showing a side panel): shows the
   *  sidebar/panel splitter handle instead of the (redundant, window-edge-only) plain-compact resize. */
  compactPanels: boolean;
  /** Render as the mini rail: icons and avatars, names in tooltips. */
  mini: boolean;
  /** Switch between the rail and the full sidebar (edge double-click, the rail's Space tile). */
  onToggleMini: () => void;
  /** Live sidebar resize from the drag handle; commit=true on pointer release. */
  onResize: (next: SidebarDrag, commit: boolean) => void;
  micEnabled: boolean;
  hasMic: boolean;
  onToggleMic: () => void;
  deafened: boolean;
  onToggleDeafen: () => void;
  inputMode: 'voice' | 'ptt';
  onCycleInputMode: () => void;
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
  /** Who can browse this client's shared folder in this Space; absent while nobody can. */
  sharingLabel?: string;

  // Moderation (Space Owner / Room Moderator)
  /** Stable userId of the Space Owner (gold star), or null when unowned. */
  ownerUserId?: string | null;
  /** Stable userId of the current room's moderator (silver star), or null. Room-scoped —
   *  the client only knows the moderator of its own room. */
  moderatorUserId?: string | null;
  /** Whether the local user owns the active Space. */
  amOwner?: boolean;
  /** Bare ids of rooms currently locked to new entrants. */
  lockedRoomIds?: string[];
  /** Lock/unlock a room (owner any active room; moderator their own). */
  onToggleRoomLock?: (roomId: string, locked: boolean) => void;
  /** Saved room settings, so they take the same authority as the room's name. */
  onToggleRoomFeature?: (roomId: string, feature: RoomFeature, enabled: boolean) => void;
  /** Open the moderation context menu for a USERS-list entry (right-click). */
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  /** Compact-dock live strip, rendered above the footer. A slot rather than the
   *  usual threaded props: it needs nine, and this keeps the Sidebar free of any
   *  stage/spotlight knowledge. */
  live?: React.ReactNode;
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
  myUserId,
  users,
  selfName,
  selfColor,
  selfAvatarUrl,
  online,
  onOpenSettings,
  selfStatus,
  onChangeStatus,
  customStatus,
  customStatusExpiresAt,
  recentStatuses,
  onRemoveRecentStatus,
  onApplyCustomStatus,

  spaces,
  activeSpaceId,
  onSelectSpace,
  onCreateSpace,
  onJoinSpace,
  onDeleteSpace,
  onSpaceSettings,
  spaceLocked,
  onToggleSpaceLock,

  hideSpaceBanner,

  compact,
  compactPanels,
  mini,
  onToggleMini,
  onResize,
  micEnabled,
  hasMic,
  onToggleMic,
  deafened,
  onToggleDeafen,
  inputMode,
  onCycleInputMode,
  arrivedUserIds,
  mutedUserIds,
  onTogglePeerMute,
  onLeaveRoom,
  onSendFile,
  onDropFiles,
  browsableUserIds,
  onBrowseFolder,
  sharingLabel,
  ownerUserId,
  moderatorUserId,
  amOwner = false,
  lockedRoomIds,
  onToggleRoomLock,
  onToggleRoomFeature,
  onUserContextMenu,
  live,
}: SidebarProps): React.JSX.Element {
  const selfInitial = selfName.trim().charAt(0).toUpperCase() || 'Y';
  const [roomsCollapsed, setRoomsCollapsed] = useSetting('roomsSectionCollapsed');
  const [menu, setMenu] = useState<{ room: Room; x: number; y: number } | null>(null);
  // The live room, not the copy taken at right-click: the menu's switches flip while it stays open.
  const menuRoom = menu && (rooms.find((r) => r.id === menu.room.id) ?? menu.room);
  const [usersCollapsed, setUsersCollapsed] = useState(false);

  const activeSpace = spaces.find((s) => s.id === activeSpaceId);

  // No rail without a Space: the Space picker is the whole sidebar there.
  const { navRef, handleResizeStart } = useSidebarResize(activeSpace != null, onResize);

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
    />
  );

  return (
    <nav className={`sidebar${mini ? ' sidebar--mini' : ''}`} ref={navRef}>
      <SpaceSwitcher
        mini={mini}
        onExpand={onToggleMini}
        spaces={spaces}
        activeSpaceId={activeSpaceId}
        onSelectSpace={onSelectSpace}
        onCreateSpace={onCreateSpace}
        onJoinSpace={onJoinSpace}
        onDeleteSpace={onDeleteSpace}
        onSpaceSettings={onSpaceSettings}
        hideSpaceBanner={hideSpaceBanner}
        myUserId={myUserId}
        spaceLocked={spaceLocked}
        onToggleSpaceLock={onToggleSpaceLock}
      />

      <div className="sidebar__scroll">
        {activeSpace && (
          <>
            {!mini && (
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
                <span>ROOMS</span>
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
            )}
            {/* The rail has no headers to reopen a collapsed list, so it shows both. */}
            {(mini || !roomsCollapsed) && rooms.map(renderRoomRow)}

            {!mini && (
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
                <span>USERS</span>
              </div>
            )}
            {(mini || !usersCollapsed) &&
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
                  onContextMenu={onUserContextMenu}
                />
              ))}
          </>
        )}
      </div>

      {live}

      <SidebarSelf
        selfName={selfName}
        selfInitial={selfInitial}
        selfColor={selfColor}
        selfAvatarUrl={selfAvatarUrl}
        online={online}
        selfStatus={selfStatus}
        onChangeStatus={onChangeStatus}
        customStatus={customStatus}
        customStatusExpiresAt={customStatusExpiresAt}
        recentStatuses={recentStatuses}
        onRemoveRecentStatus={onRemoveRecentStatus}
        onApplyCustomStatus={onApplyCustomStatus}
        onOpenSettings={onOpenSettings}
        compact={compact}
        micEnabled={micEnabled}
        hasMic={hasMic}
        onToggleMic={onToggleMic}
        deafened={deafened}
        onToggleDeafen={onToggleDeafen}
        inputMode={inputMode}
        onCycleInputMode={onCycleInputMode}
        inRoom={currentRoomId !== null}
        onLeaveRoom={onLeaveRoom}
        isOwner={amOwner}
        sharingLabel={sharingLabel}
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
          onDoubleClick={activeSpace ? onToggleMini : undefined}
          title={activeSpace ? 'Drag to resize, double-click to toggle the mini sidebar' : 'Drag to resize sidebar'}
          role="separator"
          aria-orientation="vertical"
        />
      )}
    </nav>
  );
}
