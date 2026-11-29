import { AudioLines, AudioLinesOff, Ban, DoorOpen, Eye, EyeOff, FileCheck, FileUp, FolderKey, FolderOpen, MessageCircle, UserX, Volume2, VolumeX } from 'lucide-react';
import { ConfirmButton } from './ConfirmButton';
import { usePersonActions } from '../hooks/usePersonActions';
import { usePresence } from '../hooks/usePresence';
import { useSetting } from '../hooks/useSetting';
import { useWatching } from '../hooks/useVideoSubscriptions';
import { openFolderBrowser } from '../lib/folderBrowser';
import { setVolume, toggleMute, usePeerVolume } from '../lib/peerVolumes';
import type { PersonReach } from '../lib/personActions';
import { toggleMutedUser, trustedSenders, trustedViewers } from '../lib/personLists';
import { readsChatAloud } from '../lib/ttsTriggers';
import { isWatchable, toggleWatch } from '../lib/videoSubscriptions';
import { ContextMenu, MenuSubmenu, MenuSwitchItem } from './ContextMenu';
import { TileVolumeControl } from './TileVolumeControl';
import { BeamedNote, BeamedNoteOff } from './featureIcons';

export interface UserMenuTarget {
  userId: string;
  name: string;
  x: number;
  y: number;
  flipY?: number;
}

interface UserContextMenuProps {
  menu: UserMenuTarget;
  /** Who we can reach of them: App's USERS row sets, read for this one person. */
  reach: PersonReach;
  /** In your room, where a volume level applies right now. */
  inRoom: boolean;
  onWhisper: (userId: string) => void;
  onSendFile: (userId: string) => void;
  onKickFromRoom: (userId: string) => void;
  onKickFromSpace: (userId: string) => void;
  onBan: (userId: string) => void;
  onToggleModMute: (userId: string, muted: boolean) => void;
  onClose: () => void;
}

/**
 * Right-click menu for a user (sidebar USERS row or a participant tile). It
 * reads what applies from `usePersonActions`, the same `canModerate` matrix the
 * server enforces; the volume slider, the local mutes and the file group are
 * personal preferences shown to everyone,
 * which is why this menu opens for a plain member at all.
 * They duplicate the tile's own controls on purpose: a right-click is where
 * people look for them, and a small tile has no room to show them at all.
 */
export function UserContextMenu({
  menu,
  reach,
  inRoom,
  onWhisper,
  onSendFile,
  onKickFromRoom,
  onKickFromSpace,
  onBan,
  onToggleModMute,
  onClose,
}: UserContextMenuProps): React.JSX.Element {
  const can = usePersonActions(menu.userId, reach);
  // Their VOICE, the same volume-0 silence the tile's volume icon toggles.
  const volume = usePeerVolume('voice', menu.userId);
  const voiceMuted = volume <= 0;
  const modMuted = usePresence((s) => s.mutedSoundboards.includes(menu.userId));
  const [mutedUsers] = useSetting('soundboardMutedUsers');
  const senderTrusted = trustedSenders.useHas(menu.userId);
  const viewerTrusted = trustedViewers.useHas(menu.userId);
  const sbMuted = mutedUsers.includes(menu.userId);
  const [soundboardOn] = useSetting('soundboardEnabled');
  const [chatEnabled] = useSetting('chatEnabled');
  const [chatTts] = useSetting('chatTts');
  const readAloudOn = readsChatAloud(chatEnabled, chatTts);
  const [ttsMuted] = useSetting('chatTtsMutedUsers', (ids) => ids.includes(menu.userId));
  const watching = useWatching(menu.userId);
  const watchable =
    usePresence((s) => s.peers.some((p) => p.userId === menu.userId && isWatchable(p))) && inRoom;
  const hasFileItems = can.sendFile || can.browseFolder || can.trustSender || can.trustViewer;
  const hasMain = watchable || can.whisper || can.localMute || can.modMute || hasFileItems;
  const hasKick = can.kickRoom || can.kickSpace || can.ban;
  const anyMuted = voiceMuted || (soundboardOn && sbMuted) || (readAloudOn && ttsMuted) || (can.modMute && modMuted);

  return (
    <ContextMenu x={menu.x} y={menu.y} flipY={menu.flipY} onClose={onClose}>
      <>
        {inRoom && (
          <div className="ctx-menu__volume">
            <TileVolumeControl
              displayName={menu.name}
              peerVolume={volume}
              onVolumeChange={(v) => setVolume('voice', menu.userId, v)}
              onToggleMute={() => toggleMute('voice', menu.userId)}
            />
          </div>
        )}
        {inRoom && (hasMain || hasKick) && <hr className="menu-divider" />}
        {watchable && (
          <button
            className={`menu-item${watching ? ' menu-item--danger' : ''}`}
            onClick={() => {
              toggleWatch(menu.userId);
              onClose();
            }}
          >
            {watching ? <EyeOff size={14} /> : <Eye size={14} />}
            {watching ? 'Stop watching' : 'Watch'}
          </button>
        )}
        {can.whisper && (
          <button
            className="menu-item"
            onClick={() => {
              onWhisper(menu.userId);
              onClose();
            }}
          >
            <MessageCircle size={14} />
            Whisper to {menu.name}
          </button>
        )}
        {(can.localMute || can.modMute) && (
          <MenuSubmenu
            icon={anyMuted ? VolumeX : Volume2}
            label="Mute"
            className={anyMuted ? 'menu-item--muted' : undefined}
          >
            {can.localMute && (
              <button
                className={`menu-item${voiceMuted ? ' menu-item--muted' : ''}`}
                aria-pressed={voiceMuted}
                title={`Their voice and Speak for me lines. ${menu.name}'s soundboard is unaffected.`}
                onClick={() => toggleMute('voice', menu.userId)}
              >
                {voiceMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                {voiceMuted ? 'Unmute voice' : 'Mute voice'}
              </button>
            )}
            {can.localMute && soundboardOn && (
              <button
                className={`menu-item${sbMuted ? ' menu-item--muted' : ''}`}
                aria-pressed={sbMuted}
                title={`Their soundboard only. ${menu.name}'s voice is unaffected.`}
                onClick={() => toggleMutedUser('soundboardMutedUsers', menu.userId)}
              >
                {sbMuted ? <BeamedNoteOff size={14} /> : <BeamedNote size={14} />}
                {sbMuted ? 'Unmute soundboard' : 'Mute soundboard'}
              </button>
            )}
            {can.localMute && readAloudOn && (
              <button
                className={`menu-item${ttsMuted ? ' menu-item--muted' : ''}`}
                aria-pressed={ttsMuted}
                title={`Their typed messages only. ${menu.name}'s voice is unaffected.`}
                onClick={() => toggleMutedUser('chatTtsMutedUsers', menu.userId)}
              >
                {ttsMuted ? <AudioLinesOff size={14} /> : <AudioLines size={14} />}
                {ttsMuted ? 'Unmute read-aloud' : 'Mute read-aloud'}
              </button>
            )}
            {can.localMute && can.modMute && <hr className="menu-divider" />}
            {can.modMute && (
              <button
                className={`menu-item${modMuted ? ' menu-item--muted' : ''}`}
                aria-pressed={modMuted}
                title={`Silences ${menu.name}'s soundboard for everyone in this room until it empties.`}
                onClick={() => onToggleModMute(menu.userId, !modMuted)}
              >
                {modMuted ? <BeamedNoteOff size={14} /> : <BeamedNote size={14} />}
                {modMuted ? 'Unmute soundboard for room' : 'Mute soundboard for room'}
              </button>
            )}
          </MenuSubmenu>
        )}
        {hasFileItems && (
          <MenuSubmenu icon={FileUp} label="File sharing">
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
                  openFolderBrowser(menu.userId, menu.name);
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
                on={senderTrusted}
                onToggle={() => trustedSenders.toggle(menu.userId, menu.name)}
              />
            )}
            {can.trustViewer && (
              <MenuSwitchItem
                icon={FolderKey}
                label="Trusted Folder Viewer"
                title={`${menu.name} can browse your shared folder in Spaces set to Trusted Folder Viewers.`}
                on={viewerTrusted}
                onToggle={() => trustedViewers.toggle(menu.userId, menu.name)}
              />
            )}
          </MenuSubmenu>
        )}
        {hasMain && hasKick && <hr className="menu-divider" />}
        {hasKick && (
          <MenuSubmenu icon={Ban} label="Kick/Ban" className="menu-item--danger">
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
            {can.kickSpace && (
              <ConfirmButton
                className="menu-item menu-item--danger"
                title="They'll need a new invite code to come back."
                icon={UserX}
                confirmLabel="Confirm kick?"
                onConfirm={() => {
                  onKickFromSpace(menu.userId);
                  onClose();
                }}
              >
                Kick from Space
              </ConfirmButton>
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
          </MenuSubmenu>
        )}
      </>
    </ContextMenu>
  );
}
