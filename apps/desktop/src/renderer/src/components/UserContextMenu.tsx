import { AudioLines, AudioLinesOff, Ban, DoorOpen, Eye, EyeOff, FileCheck, FileUp, FolderKey, FolderOpen, Gamepad2, MessageCircle, SquareArrowOutUpRight, UserX, Volume2, VolumeX } from 'lucide-react';
import { ConfirmButton } from './ConfirmButton';
import { usePersonActions } from '../hooks/usePersonActions';
import { usePresence } from '../hooks/usePresence';
import { useSetting } from '../hooks/useSetting';
import { useWatching } from '../hooks/useVideoSubscriptions';
import { useCurrentRoom } from '../hooks/useCurrentRoom';
import { openFolderBrowser } from '../lib/folderBrowser';
import { emit } from '../lib/outbox';
import { setVolume, toggleMute, usePeerVolume } from '../lib/peerVolumes';
import { toggleMutedUser, trustedSenders, trustedViewers } from '../lib/personLists';
import { playCue } from '../lib/sfx';
import { writeBan } from '../lib/spaceLedger';
import { readsChatAloud } from '../lib/ttsTriggers';
import { closeUserMenu, useUserMenu, type UserMenuTarget } from '../lib/userMenu';
import { popOutStage, useStageWindow } from '../lib/stageWindow';
import { isWatchable, joinVideo, toggleWatch } from '../lib/videoSubscriptions';
import { formatStatusLine } from '../lib/customStatus';
import { useLinkQuality } from '../lib/linkQuality';
import { useRemoteMedia } from '../lib/remoteMedia';
import { formatLinkQuality } from '../webrtc/linkQualityPolicy';
import { ContextMenu, MenuSubmenu, MenuSwitchItem } from './ContextMenu';
import { TileVolumeControl } from './TileVolumeControl';
import { BeamedNote, BeamedNoteOff, SignalBars } from './featureIcons';

interface UserContextMenuProps {
  menu: UserMenuTarget;
  onWhisper: (userId: string) => void;
  onSendFile: (userId: string) => void;
  onClose: () => void;
}

/**
 * Right-click menu for a user (sidebar USERS row, room avatar, tile or stage). It
 * reads what applies from `usePersonActions`, the same `canModerate` matrix the
 * server enforces; the volume slider, the local mutes and the file group are
 * personal preferences shown to everyone,
 * which is why this menu opens for a plain member at all.
 * They duplicate the tile's own controls on purpose: a right-click is where
 * people look for them, and a small tile has no room to show them at all.
 */
export function UserContextMenu({
  menu,
  onWhisper,
  onSendFile,
  onClose,
}: UserContextMenuProps): React.JSX.Element {
  const inMyRoom = useCurrentRoom() !== null;
  const theyAreHere = usePresence((s) => s.peers.some((p) => p.userId === menu.userId));
  // In your room, where a volume level applies right now.
  const inRoom = inMyRoom && theyAreHere;
  const customLine = usePresence((s) => {
    const c = s.spacePresence.find((p) => p.peer.userId === menu.userId)?.peer.customStatus;
    return formatStatusLine(c?.emoji ?? '', c?.text ?? '');
  });
  const game = usePresence((s) => s.spacePresence.find((p) => p.peer.userId === menu.userId)?.peer.playing?.name ?? '');
  const peerId = usePresence((s) => s.peers.find((p) => p.userId === menu.userId)?.id);
  const link = formatLinkQuality(useLinkQuality(peerId));
  const [weakLinkWarnings] = useSetting('weakLinkWarnings');
  const weak = useRemoteMedia((s) => (peerId ? s.media[peerId]?.weak ?? false : false)) && weakLinkWarnings;
  const can = usePersonActions(menu.userId);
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
  const poppedOut = useStageWindow() !== null;
  const canPopOut =
    usePresence((s) => s.peers.some((p) => p.userId === menu.userId && p.id === s.spotlightHolderId)) && inRoom && !poppedOut;
  const hasFileItems = can.sendFile || can.browseFolder || can.trustSender || can.trustViewer;
  const hasMain = watchable || can.whisper || can.localMute || can.modMute || hasFileItems;
  const hasKick = can.kickRoom || can.kickSpace || can.ban;
  const anyMuted = voiceMuted || (soundboardOn && sbMuted) || (readAloudOn && ttsMuted) || (can.modMute && modMuted);

  return (
    <ContextMenu x={menu.x} y={menu.y} flipY={menu.flipY} onClose={onClose}>
      <>
        {(customLine || game) && (
          <div className="ctx-menu__status">
            {customLine && <div>{customLine}</div>}
            {game && (
              <div>
                <Gamepad2 size={12} className="status-game" />
                Playing {game}
              </div>
            )}
          </div>
        )}
        {inRoom && (
          <div className="ctx-menu__volume">
            <TileVolumeControl
              displayName={menu.name}
              peerVolume={volume}
              onVolumeChange={(v) => setVolume('voice', menu.userId, v)}
              onToggleMute={() => toggleMute('voice', menu.userId)}
            />
            {link && (
              <span className={`ctx-menu__signal${weak ? ' ctx-menu__signal--weak' : ''}`} title={link} aria-label={link}>
                <SignalBars weak={weak} />
              </span>
            )}
          </div>
        )}
        {inRoom && weak && link && <div className="ctx-menu__link">{link}</div>}
        {(inRoom || customLine || game) && (hasMain || hasKick) && <hr className="menu-divider" />}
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
        {canPopOut && (
          <button
            className="menu-item"
            onClick={() => {
              if (!watching) joinVideo(menu.userId);
              popOutStage();
              onClose();
            }}
          >
            <SquareArrowOutUpRight size={14} />
            Pop out stage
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
                onClick={() => {
                  // Server-side and room-scoped: unrelated to the local soundboardMutedUsers list.
                  emit({ type: 'set-soundboard-mute', userId: menu.userId, muted: !modMuted });
                  playCue('mute-other');
                }}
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
                  emit({ type: 'kick-user', userId: menu.userId, scope: 'room' });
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
                  emit({ type: 'kick-user', userId: menu.userId, scope: 'space' });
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
                  writeBan(menu.userId);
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

/** Renders the menu `openUserMenu` asked for, if any. */
export function UserMenuHost({ onWhisper, onSendFile }: Pick<UserContextMenuProps, 'onWhisper' | 'onSendFile'>): React.JSX.Element | null {
  const menu = useUserMenu();
  return menu && <UserContextMenu menu={menu} onWhisper={onWhisper} onSendFile={onSendFile} onClose={closeUserMenu} />;
}
