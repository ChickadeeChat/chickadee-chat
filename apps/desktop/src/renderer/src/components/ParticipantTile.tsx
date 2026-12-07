import { memo } from 'react';
import { MicOff, HeadphoneOff, Eye, EyeOff, ArrowBigUpDash, Gamepad2, WifiOff, KeyRound, Monitor, MoreHorizontal, Video, Volume2, VolumeX } from 'lucide-react';
import type { PresenceStatus } from '@chickadee/shared';
import type { HealthUi } from '../webrtc/connectionHealthPolicy';
import { formatLinkQuality } from '../webrtc/linkQualityPolicy';
import { useLinkQuality } from '../lib/linkQuality';
import { useChangeFlash } from '../hooks/useChangeFlash';
import { usePeerAudioGraph } from '../hooks/usePeerAudioGraph';
import { useTransmitting } from '../hooks/useTransmitting';
import { useNatVerdict } from '../lib/natCheck';
import { toggleMute } from '../lib/peerVolumes';
import { spotlightCamera } from '../lib/stageSlot';
import { openUserMenu } from '../lib/userMenu';
import { withAlpha } from '../lib/userColors';
import { joinVideo, leaveVideo } from '../lib/videoSubscriptions';
import { formatStatusLine } from '../lib/customStatus';
import { Avatar } from './Avatar';
import { RoleStar } from './RoleStar';
import { BeamedNoteOff, SignalBars } from './featureIcons';
import { contextMenuAnchor } from './ContextMenu';

export interface ParticipantTileProps {
  displayName: string;
  isSelf: boolean;
  /** Shows the mute icon: a peer's announced mute, or our own muted-or-deafened. */
  muted: boolean;
  /** Whether this participant's camera is on (show video vs. avatar). */
  cameraOn: boolean;
  /** A peer's camera and voice; for self, our camera alone (a muted preview). */
  cameraStream: MediaStream | null;
  /**
   * Id of the camera video track on `cameraStream` (null when none). A peer's
   * flips null → trackId when a gated video track arrives on the existing stream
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
  health?: HealthUi;
  /** Remote only: ping or loss held high (`RemoteMedia.weak`); the connection note outranks it. */
  weak?: boolean;
  /** Remote only: no link opens because one side lacks the Space key ('ours' = we do, 'theirs' = they do); outranks the connection note. */
  keyGate?: 'ours' | 'theirs';
  /** A remote peer's, synced from the wire; the self tile reads whether we transmit instead. */
  speaking?: boolean;
  /** Remote only: output volume 0–2 (default 1, where 2 = 200% boost). */
  volume?: number;
  /** Remote only: this peer's raw per-listener volume factor 0–2 (drives the mute button's muted/boosted look). */
  peerVolume?: number;
  /** Remote only: the peer's session id, passed back to the id-keyed callbacks. */
  peerId?: string;
  /** Remote only: the peer's stable userId, which the hover mute and Watch buttons act on. */
  userId?: string;
  /** Whether this peer's SOUNDBOARD is muted for the local listener. Independent of their voice. */
  soundboardMuted?: boolean;
  deafened?: boolean;
  /** Remote only: auto-level incoming audio (compressor + makeup gain) to even out quiet/loud talkers. */
  normalize?: boolean;
  /** Custom avatar data URL; shown instead of the letter initial when set. */
  avatarUrl?: string | null;
  /** Whether this participant has anything to watch (`isWatchable`): feeds Watch and Stop watching. */
  watchable?: boolean;
  /** Remote only: a screen is shared; without one, Stop watching shows only on hover. */
  sharingScreen?: boolean;
  /** What this participant has on the room stage, if anything: a live chip in the tile's top-right corner. */
  onStage?: 'screen' | 'camera' | null;
  /** False while the window is minimized/hidden; detaches video to stop decode. */
  windowVisible?: boolean;
  /** Remote only: whether we've opted into ("joined") this peer's video/screen. */
  subscribed?: boolean;
  /** Self only: show the "Spotlight" button (promote this camera to the room stage). */
  showSpotlightButton?: boolean;
  /** Self only: claim the stage for this camera. */
  /** Authority badge beside the name: Space Owner (gold) / Room Moderator (silver) / none. */
  role?: 'owner' | 'moderator' | null;
  /**
   * Just arrived in the room: briefly highlights the tile. One-shot, so it's
   * deliberately outside the .app--unfocused freeze (that's for infinite
   * animations); usePresenceEvents skips it entirely while minimized.
   */
  arrived?: boolean;
  /** Hidden by a Layout switch: kept mounted, since a remote tile plays its peer's voice. */
  hidden?: boolean;
  /**
   * This participant's custom status, as two primitives so the tile's default
   * shallow `memo` keeps working (an object prop would differ every render).
   */
  statusEmoji?: string;
  statusText?: string;
  /** The line is a game (`statusLineOf`), and the status it hides, for its tooltip. */
  statusGame?: boolean;
  statusOther?: string;
  /** This participant's presence status, flashed as the sidebar's dot when it changes. */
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
  weak = false,
  keyGate,
  speaking = false,
  volume,
  peerVolume,
  peerId,
  userId,
  soundboardMuted = false,
  deafened,
  avatarUrl,
  normalize,
  watchable = false,
  sharingScreen = false,
  onStage = null,
  windowVisible = true,
  subscribed = false,
  showSpotlightButton = false,
  role = null,
  arrived = false,
  hidden = false,
  statusEmoji = '',
  statusText = '',
  statusGame = false,
  statusOther = '',
  presenceStatus,
}: ParticipantTileProps): React.JSX.Element {
  const natVerdict = useNatVerdict();
  const statusLine = formatStatusLine(statusEmoji, statusText);
  const presenceFlash = useChangeFlash(presenceStatus ?? '');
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
  // A camera on stage shows there alone; the <video> stays bound because a peer's voice plays through it.
  const showVideo = cameraOn && (isSelf || subscribed) && onStage !== 'camera';
  
  // The speaking indicators:
  // - If video is showing, the small badge avatar is outlined.
  // - If video is not showing (avatar is in the center), the center avatar is outlined.
  const showCenterAvatarRing = showSpeaking && !showVideo;
  const showCornerAvatarRing = showSpeaking && showVideo;

  // Watch (join) appears when this peer has video available but we haven't joined.
  const showWatch = !isSelf && !subscribed && watchable;

  // Health (stats-derived) outranks the raw connectionState label: a silently
  // stalled pc still reads 'connected', so only the monitor knows it's healing.
  const connNote = isSelf
    ? undefined
    : keyGate
      ? 'invite code'
      : health === 'unreachable'
      ? "can't connect"
      : health === 'failed'
        ? 'connection lost'
        : health === 'recovering'
          ? 'reconnecting…'
          : connectionState
            ? CONN_LABEL[connectionState]
            : undefined;
  // Never connected: the likely cause is a network that blocks direct connections, and there is no relay to fall back on.
  const connTitle = keyGate
    ? keyGate === 'theirs'
      ? `${displayName} needs the current invite code, so you aren't connected`
      : `You need the full invite code to connect to ${displayName}`
    : health === 'unreachable'
      ? natVerdict === 'strict' || natVerdict === 'blocked'
        ? "Your network blocks direct connections, so some people can't reach you. Another network usually helps."
        : `Can't connect to ${displayName} directly. A network on either side may block direct connections (some mobile hotspots and internet providers do). Trying another network usually helps.`
      : connNote;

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
      {presenceFlash && presenceStatus && (
        <span key={presenceStatus} className={`presence-dot presence-dot--${presenceStatus} tile__presence-flash`} aria-hidden />
      )}
    </Avatar>
  );

  return (
    <li
      className={`tile bento-tile${isSelf ? ' tile--self' : ''}${showVideo ? ' tile--video' : ''}${arrived ? ' tile--arrived' : ''}`}
      hidden={hidden}
      /* Identifies whose tile this is, so a reaction can find the avatar anchor
         inside it (see data-reaction-anchor below). */
      data-peer-id={isSelf ? 'self' : peerId}
      style={{ '--accent': color, '--accent-glow': withAlpha(color, 44) } as React.CSSProperties}
      onContextMenu={
        !isSelf && userId != null
          ? (e) => {
              e.preventDefault();
              const p = contextMenuAnchor(e);
              openUserMenu(userId, displayName, p.x, p.y);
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
        {statusGame ? <Gamepad2 size={13} className="tile__status-emoji" /> : statusEmoji && <span className="tile__status-emoji">{statusEmoji}</span>}
        <span className="tile__badge-name">{displayName}</span>
        {role && <RoleStar role={role} />}
        {muted && showVideo && <MicOff size={14} className="tile__badge-mute" />}
        {deafened && showVideo && <HeadphoneOff size={14} className="tile__badge-mute" />}
        {soundboardMuted && <BeamedNoteOff size={14} className="tile__badge-mute" />}
      </div>

      {statusLine && (
        <div className="tile__status" title={statusOther ? `${statusLine}\n${statusOther}` : statusLine}>
          {statusGame && <Gamepad2 size={12} className="status-game" />}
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
          className={`tile__conn${keyGate ? ' tile__conn--key' : ''}${connNote === 'connection lost' || connNote === "can't connect" || connNote === 'disconnected' ? ' tile__conn--lost' : ''}`}
          title={connTitle}
          aria-label={connTitle}
          role="status"
        >
          {keyGate ? <KeyRound size={16} /> : <WifiOff size={16} />}
        </div>
      )}
      {!connNote && weak && peerId && <WeakLinkNote peerId={peerId} name={displayName} />}

      {onStage && (
        <div className="tile__live" title={onStage === 'screen' ? 'Sharing on stage' : 'Camera on stage'}>
          {onStage === 'screen' ? <Monitor size={13} strokeWidth={2.5} /> : <Video size={13} strokeWidth={2.5} />}
        </div>
      )}

      {!isSelf && userId != null && (
        <button
          type="button"
          className={`tile__mute${pvMuted ? ' tile__mute--on' : ''}${pvBoosted ? ' tile__mute--boost' : ''}`}
          onClick={() => toggleMute('voice', userId)}
          title={pvMuted ? `Unmute ${displayName}` : `Mute ${displayName}`}
          aria-label={pvMuted ? `Unmute ${displayName}` : `Mute ${displayName}`}
          aria-pressed={pvMuted}
        >
          {pvMuted ? <VolumeX size={16} strokeWidth={2.5} /> : <Volume2 size={16} />}
        </button>
      )}

      {!isSelf && userId != null && (
        <button
          type="button"
          className="tile__more"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            openUserMenu(userId, displayName, r.left, r.bottom, r.top);
          }}
          title="More"
          aria-label={`More actions for ${displayName}`}
        >
          <MoreHorizontal size={16} />
        </button>
      )}

      {showSpotlightButton && (
        <button
          type="button"
          className="media-btn tile__spotlight"
          onClick={spotlightCamera}
          title="Spotlight your camera on the stage"
          aria-label="Spotlight your camera on the stage"
        >
          <ArrowBigUpDash size={16} strokeWidth={2.5} />
        </button>
      )}

      {/* Watch and Stop watching share one corner, which the conn note takes: no video
          arrives while the link is down, and a subscription is kept so it resumes after a relink. */}
      {showWatch && !connNote && userId != null && (
        <button
          type="button"
          className="media-btn tile__watch"
          onClick={() => joinVideo(userId)}
          title={`Watch ${displayName}`}
          aria-label={`Watch ${displayName}`}
        >
          <Eye size={16} strokeWidth={2.5} />
        </button>
      )}
      {!isSelf && subscribed && watchable && !connNote && userId != null && (
        <button
          type="button"
          className={`media-btn tile__leave${sharingScreen ? '' : ' tile__leave--hover'}`}
          onClick={() => leaveVideo(userId)}
          title={`Stop watching ${displayName}`}
          aria-label={`Stop watching ${displayName}`}
        >
          <EyeOff size={16} strokeWidth={2.5} />
        </button>
      )}
    </li>
  );
}

/** Mounted only while the link is weak, so only then does a tile read the 2 s numbers. */
function WeakLinkNote({ peerId, name }: { peerId: string; name: string }): React.JSX.Element {
  const reading = formatLinkQuality(useLinkQuality(peerId));
  const title = `Weak connection to ${name}${reading ? ` · ${reading}` : ''}`;
  return (
    <div className="tile__conn tile__conn--weak" title={title} aria-label={title} role="status">
      <SignalBars size={16} weak />
    </div>
  );
}

/**
 * Memoized so a high-frequency update to one peer (speaking edge, volume drag,
 * mute) re-renders only that peer's tile rather than every tile in the grid.
 * Effective only while PeerTile and SelfTile pass primitives, stable streams and
 * stable callbacks: a fresh closure here re-renders the tile on every adapter render.
 */
export const ParticipantTile = memo(ParticipantTileImpl);
