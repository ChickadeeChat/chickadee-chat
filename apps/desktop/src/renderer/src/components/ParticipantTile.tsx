import { memo } from 'react';
import { MicOff, HeadphoneOff, Eye, EyeOff, ArrowBigUpDash, WifiOff, Monitor, Video, Volume2, VolumeX } from 'lucide-react';
import type { PresenceStatus } from '@chickadee/shared';
import { useChangeFlash } from '../hooks/useChangeFlash';
import { usePeerAudioGraph } from '../hooks/usePeerAudioGraph';
import { useTransmitting } from '../hooks/useTransmitting';
import { withAlpha } from '../lib/userColors';
import { formatStatusLine } from '../lib/customStatus';
import { Avatar } from './Avatar';
import { RoleStar } from './RoleStar';
import { BeamedNoteOff } from './featureIcons';
import { contextMenuAnchor } from './ContextMenu';

export interface ParticipantTileProps {
  displayName: string;
  isSelf: boolean;
  /** Shows the mute icon: a peer's announced mute, or our own mute intent. */
  muted: boolean;
  /** Whether this participant's camera is on (show video vs. avatar). */
  cameraOn: boolean;
  /** A peer's camera and voice; for self, our camera alone (a muted preview). */
  cameraStream: MediaStream | null;
  /**
   * Remote only: id of the camera video track on `cameraStream` (null when none).
   * Flips null → trackId when a gated video track arrives on the existing stream
   * object (same msid as the mic), so the <video> re-binds without changing
   * `cameraStream`'s reference (keeping the per-peer audio graph stable).
   */
  cameraVideoId?: string | null;
  /** Remote only: id of the voice track on `cameraStream`; see usePeerAudioGraph. */
  cameraAudioId?: string | null;
  color: string;
  /** Connection state for remote peers; omitted for self. */
  connectionState?: RTCPeerConnectionState;
  /**
   * Remote only: stats-derived link health from the mesh monitor. Overrides the
   * raw connectionState note: the pc can claim 'connected' while its media is
   * dead ('recovering' = an automatic restart/relink is in flight).
   */
  health?: 'ok' | 'recovering' | 'failed';
  /** A remote peer's, synced from the wire; the self tile reads whether we transmit instead. */
  speaking?: boolean;
  /** Remote only: output volume 0–2 (default 1, where 2 = 200% boost). */
  volume?: number;
  /** Remote only: this peer's raw per-listener volume factor 0–2 (drives the mute button's muted/boosted look). */
  peerVolume?: number;
  /** Remote only: the peer's session id, passed back to the id-keyed callbacks. */
  peerId?: string;
  /** Remote only: the peer's stable userId, passed back to the video join/leave callbacks. */
  userId?: string;
  /** Remote only: toggle silence for this peer (the tile's hover mute button). */
  onToggleMute?: () => void;
  /** Whether this peer's SOUNDBOARD is muted for the local listener. Independent of their voice. */
  soundboardMuted?: boolean;
  deafened?: boolean;
  /** Remote only: auto-level incoming audio (compressor + makeup gain) to even out quiet/loud talkers. */
  normalize?: boolean;
  /** Custom avatar data URL; shown instead of the letter initial when set. */
  avatarUrl?: string | null;
  /** Whether this participant is currently sharing their screen (only feeds the Watch button). */
  screenSharing?: boolean;
  /** What this participant has on the room stage, if anything: a live chip in the tile's top-right corner. */
  onStage?: 'screen' | 'camera' | null;
  /** False while the window is minimized/hidden; detaches video to stop decode. */
  windowVisible?: boolean;
  /** Remote only: whether we've opted into ("joined") this peer's video/screen. */
  subscribed?: boolean;
  /** Remote only: join this peer's video (Watch). Takes `userId` so the handler stays stable. */
  onJoinVideo?: (userId: string) => void;
  /** Remote only: leave this peer's video (stop watching). Takes `userId` so the handler stays stable. */
  onLeaveVideo?: (userId: string) => void;
  /** Self only: show the "Spotlight" button (promote this camera to the room stage). */
  showSpotlightButton?: boolean;
  /** Self only: claim the stage for this camera. */
  onSpotlight?: () => void;
  /** Authority badge beside the name: Space Owner (gold) / Room Moderator (silver) / none. */
  role?: 'owner' | 'moderator' | null;
  /** Remote only: open the moderation context menu for this user (tile right-click). */
  onUserContextMenu?: (userId: string, name: string, x: number, y: number) => void;
  /**
   * Just arrived in the room: briefly highlights the tile. One-shot, so it's
   * deliberately outside the .app--unfocused freeze (that's for infinite
   * animations); usePresenceEvents skips it entirely while minimized.
   */
  arrived?: boolean;
  /**
   * This participant's custom status, as two primitives so the tile's default
   * shallow `memo` keeps working (an object prop would differ every render).
   */
  statusEmoji?: string;
  statusText?: string;
  /** This participant's presence status, flashed as the sidebar's dot when it changes (Invisible reads as Online to room-mates). */
  presenceStatus?: PresenceStatus;
}

const CONN_LABEL: Partial<Record<RTCPeerConnectionState, string>> = {
  new: 'connecting…',
  connecting: 'connecting…',
  disconnected: 'reconnecting…',
  failed: 'connection lost',
  closed: 'disconnected',
};

function ParticipantTileImpl({
  displayName,
  isSelf,
  muted,
  cameraOn,
  cameraStream,
  cameraVideoId,
  cameraAudioId,
  color,
  connectionState,
  health = 'ok',
  speaking = false,
  volume,
  peerVolume,
  peerId,
  userId,
  onToggleMute,
  soundboardMuted = false,
  deafened,
  avatarUrl,
  normalize,
  screenSharing = false,
  onStage = null,
  windowVisible = true,
  subscribed = false,
  onJoinVideo,
  onLeaveVideo,
  showSpotlightButton = false,
  onSpotlight,
  role = null,
  onUserContextMenu,
  arrived = false,
  statusEmoji = '',
  statusText = '',
  presenceStatus,
}: ParticipantTileProps): React.JSX.Element {
  const statusLine = formatStatusLine(statusEmoji, statusText);
  const shownPresence = presenceStatus === 'invisible' ? 'online' : (presenceStatus ?? '');
  const presenceFlash = useChangeFlash(shownPresence);
  const statusFlash = useChangeFlash(statusLine);

  // Incoming-audio plumbing (remote only): <video> binding, per-peer Web Audio
  // graph, live gain, and the no-AudioContext fallback. See usePeerAudioGraph.
  const { videoRef, audioRouted } = usePeerAudioGraph({
    cameraStream,
    cameraVideoId,
    cameraAudioId,
    isSelf,
    volume,
    normalize,
    windowVisible,
  });

  // A peer's `speaking` comes off the wire and ours from lib/transmit.ts, the
  // signal peers get, so every client renders an identical cue. Gate on
  // windowVisible so the speaking ring/glow never renders while minimized.
  const transmitting = useTransmitting(isSelf);
  const showSpeaking = (speaking || transmitting) && windowVisible;
  // Opt-in video: we only render a peer's camera/screen once we've joined them
  // (self always sees its own). Un-joined peers show their avatar + a Watch button.
  const showVideo = cameraOn && (isSelf || subscribed);
  
  // The speaking indicators:
  // - If video is showing, the small badge avatar is outlined.
  // - If video is not showing (avatar is in the center), the center avatar is outlined.
  const showCenterAvatarRing = showSpeaking && !showVideo;
  const showCornerAvatarRing = showSpeaking && showVideo;

  // Watch (join) appears when this peer has video available but we haven't joined.
  const showWatch = !isSelf && !subscribed && (cameraOn || screenSharing);

  // Health (stats-derived) outranks the raw connectionState label: a silently
  // stalled pc still reads 'connected', so only the monitor knows it's healing.
  const connNote = isSelf
    ? undefined
    : health === 'failed'
      ? 'connection lost'
      : health === 'recovering'
        ? 'reconnecting…'
        : connectionState
          ? CONN_LABEL[connectionState]
          : undefined;

  const pvMuted = (peerVolume ?? 1) <= 0;
  const pvBoosted = (peerVolume ?? 1) > 1;

  const renderAvatar = (size: 'md' | 'lg', showRing: boolean, extraOverlay?: React.ReactNode) => (
    <Avatar
      name={displayName}
      color={color}
      avatarUrl={avatarUrl}
      size={size}
      alt={displayName}
      className={`tile__avatar${size === 'md' ? ' tile__corner-avatar' : ''}${showRing ? ' tile__avatar--speaking' : ''}`}
      /* Spawn anchor for floating reactions: they rise off the person's avatar,
         not the tile box: a tile can reach the top of the shell, leaving a
         tile-anchored particle no room to travel. Exactly one of the two
         renderAvatar call sites is live at a time (centred when the camera is
         off, in the bottom-left corner when it's on), so there's always one anchor per tile. */
      data-reaction-anchor=""
    >
      {extraOverlay}
      {presenceFlash && shownPresence && (
        <span key={shownPresence} className={`presence-dot presence-dot--${shownPresence} tile__presence-flash`} aria-hidden />
      )}
    </Avatar>
  );

  return (
    <li
      className={`tile bento-tile${isSelf ? ' tile--self' : ''}${showVideo ? ' tile--video' : ''}${arrived ? ' tile--arrived' : ''}`}
      /* Identifies whose tile this is, so a reaction can find the avatar anchor
         inside it (see data-reaction-anchor below). */
      data-peer-id={isSelf ? 'self' : peerId}
      style={{ '--accent': color, '--accent-glow': withAlpha(color, 44) } as React.CSSProperties}
      onContextMenu={
        !isSelf && onUserContextMenu && userId != null
          ? (e) => {
              e.preventDefault();
              const p = contextMenuAnchor(e);
              onUserContextMenu(userId, displayName, p.x, p.y);
            }
          : undefined
      }
    >


      <video
        ref={videoRef}
        className="tile__video"
        autoPlay
        playsInline
        muted={isSelf || audioRouted}
        style={{ visibility: showVideo ? 'visible' : 'hidden' }}
      />

      {!showVideo && (
        <div className="tile__center">
          {renderAvatar(
            'lg',
            showCenterAvatarRing,
            (deafened || muted) && (
              <span className="tile__avatar-mute">
                {muted && <MicOff size={14} strokeWidth={2.5} />}
                {deafened && <HeadphoneOff size={14} strokeWidth={2.5} />}
              </span>
            )
          )}
        </div>
      )}

      {showVideo && renderAvatar('md', showCornerAvatarRing)}

      <div className="tile__badge">
        {/* Rendered in BOTH places and CSS-toggled by the layout: a large voice
            tile shows the full line below, a small one this inline emoji, and
            camera and filmstrip tiles neither (they flash the line on a change via
            .tile__status-flash). Doing it in CSS rather than with a prop is what keeps
            the tiles RoomLayout shares reconciling across the Theater
            transition (see docs/agents/spaces.md), and costs zero re-renders. */}
        {statusEmoji && <span className="tile__status-emoji">{statusEmoji}</span>}
        <span className="tile__badge-name">{displayName}</span>
        {role && <RoleStar role={role} />}
        {muted && showVideo && <MicOff size={14} className="tile__badge-mute" />}
        {deafened && showVideo && <HeadphoneOff size={14} className="tile__badge-mute" />}
        {soundboardMuted && <BeamedNoteOff size={14} className="tile__badge-mute" />}
      </div>

      {statusLine && (
        <div className="tile__status" title={statusLine}>
          {statusLine}
        </div>
      )}

      {statusFlash && statusLine && (
        <div key={statusLine} className="tile__status-flash" aria-hidden>
          {statusLine}
        </div>
      )}

      {connNote && (
        <div
          className={`tile__conn${connNote === 'connection lost' || connNote === 'disconnected' ? ' tile__conn--lost' : ''}`}
          title={connNote}
          aria-label={connNote}
          role="status"
        >
          <WifiOff size={15} />
        </div>
      )}

      {onStage && (
        <div className="tile__live" title={onStage === 'screen' ? 'Sharing on stage' : 'Camera on stage'}>
          {onStage === 'screen' ? <Monitor size={13} strokeWidth={2.5} /> : <Video size={13} strokeWidth={2.5} />}
        </div>
      )}

      {!isSelf && onToggleMute && peerId != null && (
        <button
          type="button"
          className={`tile__mute${pvMuted ? ' tile__mute--on' : ''}${pvBoosted ? ' tile__mute--boost' : ''}`}
          onClick={onToggleMute}
          title={pvMuted ? `Unmute ${displayName}` : `Mute ${displayName}`}
          aria-label={pvMuted ? `Unmute ${displayName}` : `Mute ${displayName}`}
          aria-pressed={pvMuted}
        >
          {pvMuted ? <VolumeX size={15} strokeWidth={2.5} /> : <Volume2 size={15} />}
        </button>
      )}

      {showWatch && userId != null && (
        <button
          type="button"
          className="tile__watch"
          onClick={() => onJoinVideo?.(userId)}
          title={`Watch ${displayName}`}
          aria-label={`Watch ${displayName}`}
        >
          <Eye size={15} strokeWidth={2.5} />
          <span className="tile__watch-label">Watch</span>
        </button>
      )}

      {showSpotlightButton && onSpotlight && (
        <button
          type="button"
          className="media-btn tile__spotlight"
          onClick={onSpotlight}
          title="Spotlight your camera on the stage"
          aria-label="Spotlight your camera on the stage"
        >
          <ArrowBigUpDash size={15} strokeWidth={2.5} />
        </button>
      )}

      {/* The conn note takes this corner: no video arrives while the link is down,
          and the subscription is kept so it resumes after a relink. */}
      {!isSelf && subscribed && showVideo && !connNote && userId != null && (
        <button
          type="button"
          className="media-btn tile__leave"
          onClick={() => onLeaveVideo?.(userId)}
          title={`Stop watching ${displayName}`}
          aria-label={`Stop watching ${displayName}`}
        >
          <EyeOff size={15} strokeWidth={2.5} />
        </button>
      )}
    </li>
  );
}

/**
 * Memoized so a high-frequency update to one peer (speaking edge, volume drag,
 * mute) re-renders only that peer's tile rather than every tile in the grid.
 * Effective only because the parent passes identity-stable, id-keyed callbacks
 * (see App.tsx) and otherwise-primitive props.
 */
export const ParticipantTile = memo(ParticipantTileImpl);
