import { AlertTriangle, Ban, DoorOpen, FileCheck, FileUp, FolderKey, FolderOpen, MessageSquare, Music, UserX, Volume2, VolumeX } from 'lucide-react';
import { useArmThenConfirm } from '../hooks/useArmThenConfirm';
import { toggleTrustedSender, toggleTrustedViewer } from '../hooks/useFileTransferGlue';
import { useSetting } from '../hooks/useSetting';
import { toggleSoundboardMute } from '../hooks/useSoundboardPlayback';
import { store } from '../lib/settings';
import { trustedViewerIds } from '../lib/sharedFolderPolicy';
import { ContextMenu, MenuSwitchItem } from './ContextMenu';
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
  /** Their VOICE, the same volume-0 silence the tile's volume icon toggles. */
  voiceMuted: boolean;
  /** Set only for someone in your room, where a level applies right now. */
  volume?: number;
  onVolumeChange?: (volume: number) => void;
  /** Present for an online member other than yourself who has Chat on. */
  onWhisper?: (userId: string) => void;
  /** Present for an online member other than yourself. */
  onSendFile?: (userId: string) => void;
  /** Present when their shared folder is open to this client. */
  onBrowseFolder?: (userId: string, name: string) => void;
  /** Owner or the room's moderator: silence their soundboard for the WHOLE room. */
  showModMute: boolean;
  modMuted: boolean;
  onKickFromRoom: (userId: string) => void;
  onKickFromSpace: (userId: string) => void;
  onBan: (userId: string) => void;
  onToggleVoiceMute: (userId: string) => void;
  onToggleModMute: (userId: string, muted: boolean) => void;
  onClose: () => void;
}

/**
 * Right-click menu for a user (sidebar USERS row or a participant tile). The
 * parent computes which items apply and renders this only when at least one
 * does — nobody ever sees an empty shell.
 *
 * Mostly moderation, gated by the canModerate matrix the server enforces, but
 * the volume slider, the two local mutes (voice and soundboard) and the file
 * group are personal preferences shown to everyone, which is why this menu
 * opens for a plain member at all.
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
  voiceMuted,
  volume,
  onVolumeChange,
  onWhisper,
  onSendFile,
  onBrowseFolder,
  showModMute,
  modMuted,
  onKickFromRoom,
  onKickFromSpace,
  onBan,
  onToggleVoiceMute,
  onToggleModMute,
  onClose,
}: UserContextMenuProps): React.JSX.Element {
  const [mutedUsers] = useSetting('soundboardMutedUsers');
  const [autoAcceptUsers] = useSetting('autoAcceptUsers');
  const [incomingFiles] = useSetting('incomingFiles');
  const [trustedFolderViewers] = useSetting('trustedFolderViewers');
  const [sharingEnabled] = useSetting('sharedFolderEnabled');
  // Trust is a personal preference, like the mutes: never offered for yourself,
  // and only while it could matter.
  const isSelf = menu.userId === store.getUserId();
  const showTrustSender = !isSelf && incomingFiles !== 'nobody';
  const showTrustViewer = !isSelf && sharingEnabled;
  const sbMuted = mutedUsers.includes(menu.userId);
  const ban = useArmThenConfirm();
  const hasGeneral = showLocalMute || showModMute || showKickRoom || Boolean(onWhisper);
  const hasFileItems = Boolean(onSendFile || onBrowseFolder || showTrustSender || showTrustViewer);

  // Arm-then-confirm (mirrors the sidebar's Delete/Leave Space button): a
  // first click grows this row into a labeled danger state INSTEAD of
  // closing the menu (unlike the action items here, which close on click):
  // a native window.confirm() would have blocked the app, but a menu that
  // vanished on the first click would give no chance to confirm at all. A
  // second click (or the timeout lapsing) resolves it; clicking away closes
  // the whole menu as normal, discarding the arm.
  function handleBanClick(): void {
    ban.press(() => {
      onBan(menu.userId);
      onClose();
    });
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
        {volume !== undefined && onVolumeChange && (hasGeneral || hasFileItems || showKickSpace || showBan) && (
          <hr className="ctx-menu__divider" />
        )}
        {onWhisper && (
          <button
            className="menu-item"
            onClick={() => {
              onWhisper(menu.userId);
              onClose();
            }}
          >
            <MessageSquare size={14} />
            Whisper to {menu.name}
          </button>
        )}
        {showLocalMute && (
          <button
            className={`menu-item${voiceMuted ? ' menu-item--muted' : ''}`}
            aria-pressed={voiceMuted}
            title={`Their voice only. ${menu.name}'s soundboard is unaffected.`}
            onClick={() => onToggleVoiceMute(menu.userId)}
          >
            {voiceMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
            {voiceMuted ? 'Unmute voice' : 'Mute voice'}
          </button>
        )}
        {showLocalMute && (
          <button
            className={`menu-item${sbMuted ? ' menu-item--muted' : ''}`}
            aria-pressed={sbMuted}
            title={`Their soundboard only. ${menu.name}'s voice is unaffected.`}
            onClick={() => toggleSoundboardMute(menu.userId)}
          >
            <Music size={14} />
            {sbMuted ? 'Unmute soundboard' : 'Mute soundboard'}
          </button>
        )}
        {showModMute && (
          <button
            className={`menu-item${modMuted ? ' menu-item--muted' : ''}`}
            aria-pressed={modMuted}
            title={`Silences ${menu.name}'s soundboard for everyone in this room until it empties.`}
            onClick={() => onToggleModMute(menu.userId, !modMuted)}
          >
            <Music size={14} />
            {modMuted ? 'Unmute soundboard for room' : 'Mute soundboard for room'}
          </button>
        )}
        {showKickRoom && (
          <button
            className="menu-item menu-item--danger"
            onClick={() => {
              onKickFromRoom(menu.userId);
              onClose();
            }}
          >
            <DoorOpen size={14} />
            Kick from room
          </button>
        )}
        {hasFileItems && hasGeneral && <hr className="ctx-menu__divider" />}
        {onSendFile && (
          <button
            className="menu-item"
            onClick={() => {
              onSendFile(menu.userId);
              onClose();
            }}
          >
            <FileUp size={14} />
            Send a file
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
        {showTrustSender && (
          <MenuSwitchItem
            icon={FileCheck}
            label="Trusted File Sender"
            title={`Files from ${menu.name} skip the prompt and save to your download folder.`}
            on={autoAcceptUsers.some((u) => u.userId === menu.userId)}
            onToggle={() => toggleTrustedSender(menu.userId, menu.name)}
          />
        )}
        {showTrustViewer && (
          <MenuSwitchItem
            icon={FolderKey}
            label="Trusted Folder Viewer"
            title={`${menu.name} can browse your shared folder in Spaces set to Trusted Folder Viewers.`}
            on={trustedViewerIds(trustedFolderViewers).has(menu.userId)}
            onToggle={() => toggleTrustedViewer(menu.userId, menu.name)}
          />
        )}
        {(showKickSpace || showBan) && (hasGeneral || hasFileItems || volume !== undefined) && (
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
            className={`menu-item menu-item--danger${ban.armed ? ' menu-item--armed-danger' : ''}`}
            title={ban.armed ? undefined : "They won't be able to rejoin until unbanned (Space Settings)."}
            onClick={handleBanClick}
          >
            {ban.armed ? (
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
