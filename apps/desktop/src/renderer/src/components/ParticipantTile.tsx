import { memo, useMemo, useState } from 'react';
import { MicOff, Music, HeadphoneOff, Play, EyeOff, Maximize2, WifiOff } from 'lucide-react';
import { sanitizeAvatarDataUrl } from '@chickadee/shared';
import { usePeerAudioGraph } from '../hooks/usePeerAudioGraph';
import { useDismissTimeout } from '../hooks/useDismissTimeout';
import { useTransmitting } from '../hooks/useTransmitting';
import { contrastInk, withAlpha } from '../lib/userColors';
import { formatStatusLine } from '../lib/customStatus';
import { TileVolumeControl } from './TileVolumeControl';
import { RoleStar } from './RoleStar';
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
   * raw connectionState note — the pc can claim 'connected' while its media is
   * dead ('recovering' = an automatic restart/relink is in flight).
   */
  health?: 'ok' | 'recovering' | 'failed';
  /** A remote peer's, synced from the wire; the self tile reads whether we transmit instead. */
  speaking?: boolean;
  /** Remote only: output volume 0–2 (default 1, where 2 = 200% boost). */
  volume?: number;
  /** Remote only: this peer's raw per-listener volume factor 0–2 (drives the hover slider). */
  peerVolume?: number;
  /** Remote only: the peer's session id, passed back to the id-keyed callbacks. */
  peerId?: string;
  /** Remote only: the peer's stable userId, passed back to the video join/leave callbacks. */
  userId?: string;
  /**
   * Remote only: set this peer's per-listener volume. Takes `peerId` so the
   * handler can stay identity-stable in the parent (no per-tile closure) — that's
   * what lets this tile's React.memo skip re-renders on other peers' updates.
   */
  onVolumeChange?: (peerId: string, v: number) => void;
  /** Remote only: toggle silence for this peer (click the volume icon). */
  onToggleMute?: (peerId: string) => void;
  /** Whether this peer's SOUNDBOARD is muted for the local listener. Independent of their voice. */
  soundboardMuted?: boolean;
  /** Keyed by stable userId, unlike onToggleMute: the mute list persists across their reconnects. */
  onToggleSoundboardMute?: (userId: string) => void;
  deafened?: boolean;
  /** Remote only: auto-level incoming audio (compressor + makeup gain) to even out quiet/loud talkers. */
  normalize?: boolean;
  /** Custom avatar data URL; shown instead of the letter initial when set. */
  avatarUrl?: string | null;
  /** Whether this participant is currently sharing their screen (drives the frame cue). */
  screenSharing?: boolean;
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
   * Just arrived in the room — briefly highlights the tile. One-shot, so it's
   * deliberately outside the .app--unfocused freeze (that's for infinite
   * animations); usePresenceEvents skips it entirely while minimized.
   */
  arrived?: boolean;
  /**
   * This participant's custom status, as two primitives so the tile's default
   * shallow `memo` keeps working (an object prop would differ every render).
   * Already re-validated by the caller via `resolveCustomStatus`.
   */
  statusEmoji?: string;
  statusText?: string;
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
  onVolumeChange,
  onToggleMute,
  soundboardMuted = false,
  onToggleSoundboardMute,
  deafened,
  avatarUrl,
  normalize,
  screenSharing = false,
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
}: ParticipantTileProps): React.JSX.Element {
  const statusLine = formatStatusLine(statusEmoji, statusText);
  // Validate peer-supplied avatar data URLs before rendering (defense in depth;
  // the server already sanitizes, but never trust an <img src> from the wire).
  // Memoized so the base64 validation doesn't re-run on unrelated re-renders
  // (speaking edges, chat messages, volume drags all re-render the tile).
  const safeAvatarUrl = useMemo(() => sanitizeAvatarDataUrl(avatarUrl), [avatarUrl]);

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
  const showBadgeAvatarRing = showSpeaking && showVideo;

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
  const initial = displayName.trim().charAt(0).toUpperCase() || '?';

  // Per-listener volume control (remote peers only): a corner icon that reveals a
  // slider on hover. Edits this peer's raw volume factor; master/deafen apply separately.
  const [sbLinger, setSbLinger] = useState(false);
  const { arm: armSbLinger, cancel: cancelSbLinger } = useDismissTimeout(() => setSbLinger(false));

  const showVolumeControl = !isSelf && onVolumeChange != null && peerId != null;

  const renderAvatar = (size: 'sm' | 'lg', showRing: boolean, extraOverlay?: React.ReactNode) => (
    <div
      className={`avatar avatar--${size} tile__avatar${showRing ? ' tile__avatar--speaking' : ''}`}
      /* Spawn anchor for floating reactions: they rise off the person's avatar,
         not the tile box — a tile can reach the top of the shell, leaving a
         tile-anchored particle no room to travel. Exactly one of the two
         renderAvatar call sites is live at a time (centred when the camera is
         off, badge-sized when it's on), so there's always one anchor per tile. */
      data-reaction-anchor=""
      style={
        safeAvatarUrl ? undefined : { background: color, color: contrastInk(color) }
      }
    >
      {safeAvatarUrl ? (
        <img src={safeAvatarUrl} alt={displayName} />
      ) : (
        initial
      )}
      {extraOverlay}
    </div>
  );

  return (
    <li
      className={`tile${isSelf ? ' tile--self' : ''}${showVideo ? ' tile--video' : ''}${arrived ? ' tile--arrived' : ''}`}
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

      <div className="tile__badge">
        {showVideo && renderAvatar('sm', showBadgeAvatarRing)}
        {/* Rendered in BOTH places and CSS-toggled by the layout: `.grid` hides
            this inline emoji and shows the full line below, `.filmstrip` does
            the reverse. Doing it in CSS rather than with a prop is what keeps
            App's single shared `tiles` fragment reconciling across the Theater
            transition (see docs/agents/spaces.md) — and costs zero re-renders. */}
        {statusEmoji && <span className="tile__status-emoji">{statusEmoji}</span>}
        <span className="tile__badge-name">{displayName}</span>
        {role && <RoleStar role={role} />}
        {muted && showVideo && <MicOff size={14} className="tile__badge-mute" />}
        {deafened && showVideo && <HeadphoneOff size={14} className="tile__badge-mute" />}
      </div>

      {statusLine && (
        <div className="tile__status" title={statusLine}>
          {statusLine}
        </div>
      )}

      {connNote && (
        <div className="tile__conn" title={connNote}>
          <WifiOff size={12} />
          <span className="tile__conn-label">{connNote}</span>
        </div>
      )}

      {showVolumeControl && peerId != null && (
        /* Stacked rather than a third control in the volume pill: that pill's
           width is already animated between two fixed states, and a second
           subject inside it would make the icon it collapses to ambiguous. */
        <div className="tile__volume-stack">
          {onToggleSoundboardMute && userId != null && (
            <button
              type="button"
              className={`tile__sb-mute${soundboardMuted ? ' tile__sb-mute--on' : ''}${sbLinger ? ' tile__sb-mute--linger' : ''}`}
              onClick={(e) => {
                const wasMuted = soundboardMuted;
                onToggleSoundboardMute(userId);
                if (!wasMuted) return cancelSbLinger();
                // Unmuting drops --on, but the click left the button focused and
                // :focus-within would hold it on screen until you clicked away.
                // Blur now and hold it with a class instead, so the state change
                // is visible for a moment and then it goes on its own.
                e.currentTarget.blur();
                setSbLinger(true);
                armSbLinger(1500);
              }}
              title={soundboardMuted ? `Unmute ${displayName}'s soundboard` : `Mute ${displayName}'s soundboard`}
              aria-label={soundboardMuted ? `Unmute ${displayName}'s soundboard` : `Mute ${displayName}'s soundboard`}
              aria-pressed={soundboardMuted}
            >
              <Music size={15} />
            </button>
          )}
          <TileVolumeControl
            displayName={displayName}
            peerVolume={peerVolume ?? 1}
            onVolumeChange={(v) => onVolumeChange?.(peerId, v)}
            onToggleMute={onToggleMute ? () => onToggleMute(peerId) : undefined}
          />
        </div>
      )}

      {showWatch && userId != null && (
        <button
          type="button"
          className="tile__watch"
          onClick={() => onJoinVideo?.(userId)}
          title={`Watch ${displayName}`}
          aria-label={`Watch ${displayName}`}
        >
          <Play size={15} strokeWidth={2.5} fill="currentColor" />
          <span className="tile__watch-label">Watch</span>
        </button>
      )}

      {showSpotlightButton && onSpotlight && (
        <button
          type="button"
          className="tile__spotlight"
          onClick={onSpotlight}
          title="Spotlight your camera on the stage"
          aria-label="Spotlight your camera on the stage"
        >
          <Maximize2 size={14} strokeWidth={2.5} />
        </button>
      )}

      {!isSelf && subscribed && showVideo && userId != null && (
        <button
          type="button"
          className="tile__leave"
          onClick={() => onLeaveVideo?.(userId)}
          title={`Stop watching ${displayName}`}
          aria-label={`Stop watching ${displayName}`}
        >
          <EyeOff size={14} strokeWidth={2.5} />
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
