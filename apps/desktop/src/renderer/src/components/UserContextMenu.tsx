import { useState } from 'react';
import { AlertTriangle, Ban, DoorOpen, FileCheck, FolderKey, FolderOpen, Music, UserX, Volume2, VolumeX } from 'lucide-react';
import { useDismissTimeout } from '../hooks/useDismissTimeout';
import { ContextMenu } from './ContextMenu';
import { TileVolumeControl } from './TileVolumeControl';

export interface UserMenuTarget {
  userId: string;
  name: string;
  x: number;
  y: number;
}

interface UserContextMenuProps {
  menu: UserMenuTarget;
  /** Kick the target out of their current room (they stay in the Space). */
  showKickRoom: boolean;
  /** Owner only: disconnect the target from the Space (they can rejoin). */
  showKickSpace: boolean;
  /** Owner only: ban the target's userId from the Space (confirmed here). */
  showBan: boolean;
  /** Anyone may silence anyone else for themselves — neither of these is moderation. */
  showLocalMute: boolean;
  locallyMuted: boolean;
  /** Their VOICE, the same volume-0 silence the tile's volume icon toggles. */
  voiceMuted: boolean;
  /** Set only for someone in your room, where a level applies right now. */
  volume?: number;
  onVolumeChange?: (volume: number) => void;
  fileTrusted: boolean;
  /** Absent for yourself. Trusting is a personal preference, like the mutes. */
  onToggleFileTrust?: (userId: string, name: string) => void;
  /** Present when their shared folder is open to this client. */
  onBrowseFolder?: (userId: string, name: string) => void;
  folderPicked: boolean;
  /** Present while this client shares a folder, and never for yourself. */
  onTogglePicked?: (userId: string, name: string) => void;
  /** Owner or the room's moderator: silence their soundboard for the WHOLE room. */
  showModMute: boolean;
  modMuted: boolean;
  onKickFromRoom: (userId: string) => void;
  onKickFromSpace: (userId: string) => void;
  onBan: (userId: string) => void;
  onToggleLocalMute: (userId: string) => void;
  onToggleVoiceMute: (userId: string) => void;
  onToggleModMute: (userId: string, muted: boolean) => void;
  onClose: () => void;
}

/**
 * Right-click menu for a user (sidebar USERS row or a participant tile). The
 * parent computes which items apply and renders this only when at least one
 * does — nobody ever sees an empty shell.
 *
 * Mostly moderation, mirroring the server's canModerate matrix, but the volume
 * slider, the two local mutes (voice and soundboard) and the file items are
 * personal preferences shown to everyone, which is why this menu opens for a
 * plain member at all.
 * They duplicate the tile's own controls on purpose: a right-click is where
 * people look for them, and a small tile has no room to show them at all.
 *
 * lucide has no MusicOff, so the soundboard rows keep a constant glyph and let
 * the label carry the state — a Music/Music2 pair reads as two instruments.
 */
export function UserContextMenu({
  menu,
  showKickRoom,
  showKickSpace,
  showBan,
  showLocalMute,
  locallyMuted,
  voiceMuted,
  volume,
  onVolumeChange,
  fileTrusted,
  onToggleFileTrust,
  onBrowseFolder,
  folderPicked,
  onTogglePicked,
  showModMute,
  modMuted,
  onKickFromRoom,
  onKickFromSpace,
  onBan,
  onToggleLocalMute,
  onToggleVoiceMute,
  onToggleModMute,
  onClose,
}: UserContextMenuProps): React.JSX.Element {
  const [banArmed, setBanArmed] = useState(false);
  const { arm: armBan, cancel: cancelArmBan } = useDismissTimeout(() => setBanArmed(false));

  // Arm-then-confirm (mirrors the sidebar's Delete/Leave Space button): a
  // first click grows this row into a labeled danger state INSTEAD of
  // closing the menu (unlike every other item here, which acts + closes
  // immediately) — a native window.confirm() would have blocked the app,
  // but a menu that vanished on the first click would give no chance to
  // confirm at all. A second click (or the timeout lapsing) resolves it;
  // clicking away closes the whole menu as normal, discarding the arm.
  function handleBanClick(): void {
    if (banArmed) {
      cancelArmBan();
      onBan(menu.userId);
      onClose();
    } else {
      setBanArmed(true);
      armBan(4000);
    }
  }

  return (
    <ContextMenu x={menu.x} y={menu.y} onClose={onClose}>
      <>
        {volume !== undefined && onVolumeChange && (
          <div className="ctx-menu__volume">
            <TileVolumeControl
              displayName={menu.name}
              peerVolume={volume}
              onVolumeChange={onVolumeChange}
              onToggleMute={() => onToggleVoiceMute(menu.userId)}
            />
          </div>
        )}
        {volume !== undefined && onVolumeChange && (showLocalMute || showModMute || showKickRoom || showKickSpace || showBan) && (
          <hr className="ctx-menu__divider" />
        )}
        {showLocalMute && (
          <button
            className="menu-item"
            title={`Their voice only. ${menu.name}'s soundboard is unaffected.`}
            onClick={() => {
              onToggleVoiceMute(menu.userId);
              onClose();
            }}
          >
            {voiceMuted ? <Volume2 size={14} /> : <VolumeX size={14} />}
            {voiceMuted ? 'Unmute voice' : 'Mute voice'}
          </button>
        )}
        {showLocalMute && (
          <button
            className="menu-item"
            title={`Their soundboard only. ${menu.name}'s voice is unaffected.`}
            onClick={() => {
              onToggleLocalMute(menu.userId);
              onClose();
            }}
          >
            <Music size={14} />
            {locallyMuted ? 'Unmute soundboard' : 'Mute soundboard'}
          </button>
        )}
        {onBrowseFolder && (
          <button
            className="menu-item"
            onClick={() => {
              onBrowseFolder(menu.userId, menu.name);
              onClose();
            }}
          >
            <FolderOpen size={14} />
            Browse shared folder
          </button>
        )}
        {onToggleFileTrust && (
          <button
            className="menu-item"
            title={`Files from ${menu.name} skip the prompt and save to your download folder.`}
            onClick={() => {
              onToggleFileTrust(menu.userId, menu.name);
              onClose();
            }}
          >
            <FileCheck size={14} />
            {fileTrusted ? 'Stop auto-accepting files' : 'Auto-accept files'}
          </button>
        )}
        {onTogglePicked && (
          <button
            className="menu-item"
            title={`Spaces set to Picked people show ${menu.name} your shared folder.`}
            onClick={() => {
              onTogglePicked(menu.userId, menu.name);
              onClose();
            }}
          >
            <FolderKey size={14} />
            {folderPicked ? 'Stop letting them browse your folder' : 'Let them browse your folder'}
          </button>
        )}
        {showModMute && (
          <button
            className="menu-item"
            title={`Silences ${menu.name}'s soundboard for everyone in this room until it empties.`}
            onClick={() => {
              onToggleModMute(menu.userId, !modMuted);
              onClose();
            }}
          >
            <Music size={14} />
            {modMuted ? 'Unmute soundboard for room' : 'Mute soundboard for room'}
          </button>
        )}
        {showKickRoom && (
          <button
            className="menu-item"
            onClick={() => {
              onKickFromRoom(menu.userId);
              onClose();
            }}
          >
            <DoorOpen size={14} />
            Kick from room
          </button>
        )}
        {(showKickSpace || showBan) && (showLocalMute || showModMute || showKickRoom || volume !== undefined) && (
          <hr className="ctx-menu__divider" />
        )}
        {showKickSpace && (
          <button
            className="menu-item menu-item--danger"
            onClick={() => {
              onKickFromSpace(menu.userId);
              onClose();
            }}
          >
            <UserX size={14} />
            Kick from Space
          </button>
        )}
        {showBan && (
          <button
            className={`menu-item menu-item--danger${banArmed ? ' menu-item--armed-danger' : ''}`}
            title={banArmed ? undefined : "They won't be able to rejoin until unbanned (Space Settings)."}
            onClick={handleBanClick}
          >
            {banArmed ? (
              <>
                <AlertTriangle size={14} />
                Confirm ban?
              </>
            ) : (
              <>
                <Ban size={14} />
                Ban from Space
              </>
            )}
          </button>
        )}
      </>
    </ContextMenu>
  );
}
