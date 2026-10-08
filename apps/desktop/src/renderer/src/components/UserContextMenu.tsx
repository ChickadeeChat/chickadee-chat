import { Ban, DoorOpen, FileCheck, FileUp, FolderKey, FolderOpen, MessageSquare, Music, UserX, Volume2, VolumeX } from 'lucide-react';
import { ConfirmButton } from './ConfirmButton';
import { usePersonActions } from '../hooks/usePersonActions';
import { usePresence } from '../hooks/usePresence';
import { useSetting } from '../hooks/useSetting';
import { toggleLocalSoundboardMute, toggleTrustedSender, toggleTrustedViewer } from '../lib/personLists';
import { trustedViewerIds } from '../lib/sharedFolderPolicy';
import { ContextMenu, MenuSwitchItem } from './ContextMenu';
import { TileVolumeControl } from './TileVolumeControl';
import { MusicOff } from './MusicOff';

export interface UserMenuTarget {
  userId: string;
  name: string;
  x: number;
  y: number;
}

interface UserContextMenuProps {
  menu: UserMenuTarget;
  /** Their shared folder is open to this client. */
  browsable: boolean;
  /** Their VOICE, the same volume-0 silence the tile's volume icon toggles. */
  voiceMuted: boolean;
  /** Set only for someone in your room, where a level applies right now. */
  volume?: number;
  onVolumeChange?: (volume: number) => void;
  onWhisper: (userId: string) => void;
  onSendFile: (userId: string) => void;
  onBrowseFolder: (userId: string, name: string) => void;
  onKickFromRoom: (userId: string) => void;
  onKickFromSpace: (userId: string) => void;
  onBan: (userId: string) => void;
  onToggleVoiceMute: (userId: string) => void;
  onToggleModMute: (userId: string, muted: boolean) => void;
  onClose: () => void;
}

/**
 * Right-click menu for a user (sidebar USERS row or a participant tile). It
 * reads what applies from `usePersonActions`, the same `canModerate` matrix the
 * server enforces; the volume slider, the two local mutes (voice and
 * soundboard) and the file group are personal preferences shown to everyone,
 * which is why this menu opens for a plain member at all.
 * They duplicate the tile's own controls on purpose: a right-click is where
 * people look for them, and a small tile has no room to show them at all.
 */
export function UserContextMenu({
  menu,
  browsable,
  voiceMuted,
  volume,
  onVolumeChange,
  onWhisper,
  onSendFile,
  onBrowseFolder,
  onKickFromRoom,
  onKickFromSpace,
  onBan,
  onToggleVoiceMute,
  onToggleModMute,
  onClose,
}: UserContextMenuProps): React.JSX.Element {
  const can = usePersonActions(menu.userId, browsable);
  const modMuted = usePresence((s) => s.mutedSoundboards.includes(menu.userId));
  const [mutedUsers] = useSetting('soundboardMutedUsers');
  const [autoAcceptUsers] = useSetting('autoAcceptUsers');
  const [trustedFolderViewers] = useSetting('trustedFolderViewers');
  const sbMuted = mutedUsers.includes(menu.userId);
  const hasGeneral = can.localMute || can.modMute || can.kickRoom || can.whisper;
  const hasFileItems = can.sendFile || can.browseFolder || can.trustSender || can.trustViewer;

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
        {volume !== undefined && onVolumeChange && (hasGeneral || hasFileItems || can.kickSpace || can.ban) && (
          <hr className="ctx-menu__divider" />
        )}
        {can.whisper && (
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
        {can.localMute && (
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
        {can.localMute && (
          <button
            className={`menu-item${sbMuted ? ' menu-item--muted' : ''}`}
            aria-pressed={sbMuted}
            title={`Their soundboard only. ${menu.name}'s voice is unaffected.`}
            onClick={() => toggleLocalSoundboardMute(menu.userId)}
          >
            {sbMuted ? <MusicOff size={14} /> : <Music size={14} />}
            {sbMuted ? 'Unmute soundboard' : 'Mute soundboard'}
          </button>
        )}
        {can.modMute && (
          <button
            className={`menu-item${modMuted ? ' menu-item--muted' : ''}`}
            aria-pressed={modMuted}
            title={`Silences ${menu.name}'s soundboard for everyone in this room until it empties.`}
            onClick={() => onToggleModMute(menu.userId, !modMuted)}
          >
            {modMuted ? <MusicOff size={14} /> : <Music size={14} />}
            {modMuted ? 'Unmute soundboard for room' : 'Mute soundboard for room'}
          </button>
        )}
        {can.kickRoom && (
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
        {can.sendFile && (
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
        {can.browseFolder && (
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
        {can.trustSender && (
          <MenuSwitchItem
            icon={FileCheck}
            label="Trusted File Sender"
            title={`Files from ${menu.name} skip the prompt and save to your download folder.`}
            on={autoAcceptUsers.some((u) => u.userId === menu.userId)}
            onToggle={() => toggleTrustedSender(menu.userId, menu.name)}
          />
        )}
        {can.trustViewer && (
          <MenuSwitchItem
            icon={FolderKey}
            label="Trusted Folder Viewer"
            title={`${menu.name} can browse your shared folder in Spaces set to Trusted Folder Viewers.`}
            on={trustedViewerIds(trustedFolderViewers).has(menu.userId)}
            onToggle={() => toggleTrustedViewer(menu.userId, menu.name)}
          />
        )}
        {(can.kickSpace || can.ban) && (hasGeneral || hasFileItems || volume !== undefined) && (
          <hr className="ctx-menu__divider" />
        )}
        {can.kickSpace && (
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
        {can.ban && (
          <ConfirmButton
            className="menu-item menu-item--danger"
            title="They won't be able to rejoin until unbanned (Space Settings)."
            icon={Ban}
            confirmLabel="Confirm ban?"
            onConfirm={() => {
              onBan(menu.userId);
              onClose();
            }}
          >
            Ban from Space
          </ConfirmButton>
        )}
      </>
    </ContextMenu>
  );
}
