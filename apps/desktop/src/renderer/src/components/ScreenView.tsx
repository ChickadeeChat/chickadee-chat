import { useEffect, useMemo, useRef } from 'react';
import { EyeOff, Eye, Expand, Shrink, MicOff, HeadphoneOff, ArrowBigDownDash, ArrowLeftRight, Monitor, SquareArrowOutUpRight, Video } from 'lucide-react';
import { useChangeFlash } from '../hooks/useChangeFlash';
import { useAudioGraph } from '../hooks/useAudioGraph';
import { openModal } from '../lib/modals';
import { unspotlight } from '../lib/stageSlot';
import { TileVolumeControl } from './TileVolumeControl';

export interface ScreenViewProps {
  displayName: string;
  /** The holder's accent, for the label's name as on their gallery tile. */
  color: string;
  isSelf: boolean;
  /** The holder's custom status, flashed on change. */
  statusLine?: string;
  /** What the stage is showing: a screen share or a spotlighted camera. */
  kind?: 'screen' | 'camera';
  stream: MediaStream | null;
  /** False while the window is minimized/hidden; pauses video decode (audio kept). */
  windowVisible?: boolean;
  /** Remote only: leave this peer's stream (stop watching). */
  onLeave?: () => void;
  onContextMenu?: React.MouseEventHandler;
  /** Self camera only: take our camera off the stage. */
  canTakeOffStage?: boolean;
  /** Self screen share in the main window only: open the picker to switch the shared source. */
  canSwitchSource?: boolean;
  /** Self only: display names of peers currently watching our stream. */
  watcherNames?: string[];
  /**
   * Remote screen share only: this peer's raw 0–2 screen-audio factor, independent
   * of their voice volume (a camera has no separate audio track); deafen and the
   * output volume are folded in here.
   */
  screenAudioLevel?: number;
  onScreenAudioVolumeChange?: (v: number) => void;
  onToggleScreenAudioMute?: () => void;
  /** Whether this stage stream currently fills the whole window. */
  fillScreen: boolean;
  onToggleFillScreen: () => void;
  /** Moves the stage to its own window; absent in that window. */
  onPopOut?: () => void;
  /** The LOCAL user's mute and deafen, whoever is on stage. */
  selfMuted: boolean;
  selfDeafened: boolean;
}

/**
 * Large presentation view of the room stage: a shared screen or a spotlighted
 * camera. Uses object-fit: contain so the whole frame is visible (never cropped);
 * a self camera is mirrored. The `<video>` element itself is always muted (self
 * to avoid echoing our own captured audio, remote to avoid double-playing audio
 * that a Web Audio graph already routes elsewhere): see the screen-audio graph
 * below for how a remote screen share's audio actually reaches the speakers.
 */
export function ScreenView({
  displayName,
  color,
  isSelf,
  statusLine,
  kind = 'screen',
  stream,
  windowVisible = true,
  onLeave,
  onContextMenu,
  canTakeOffStage,
  canSwitchSource,
  watcherNames,
  screenAudioLevel,
  onScreenAudioVolumeChange,
  onToggleScreenAudioMute,
  fillScreen,
  onToggleFillScreen,
  onPopOut,
  selfMuted,
  selfDeafened,
}: ScreenViewProps): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null);
  const statusFlash = useChangeFlash(statusLine ?? '');

  // The share's audio alone: the graph's source, and the element's binding while
  // minimized/hidden, so the game audio keeps playing while Chromium stops decoding
  // the dropped video. Keyed on the track id, since a share restarted with audio adds
  // it to the same stream object; a share without audio yields null, and no graph.
  const audioTrackId = stream?.getAudioTracks()[0]?.id ?? null;
  const audioOnlyStream = useMemo(() => {
    if (!stream) return null;
    const audio = stream.getAudioTracks();
    return audio.length ? new MediaStream(audio) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- audioTrackId is the rebuild key
  }, [stream, audioTrackId]);

  // Screen share usually arrives as a fresh stream object, but if loopback audio
  // lands on it before the screen video track, the video would be a late addition
  // to an already-bound srcObject (Chromium won't auto-paint it). Key on the video
  // track id and bind a fresh wrapper to force a repaint when it appears.
  const videoTrackId = stream?.getVideoTracks()[0]?.id ?? null;
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = windowVisible && stream ? new MediaStream(stream.getTracks()) : audioOnlyStream;
  }, [stream, videoTrackId, windowVisible, audioOnlyStream]);

  // Screen-share audio gets its own Web Audio gain graph (independent of voice
  // volume) so it can be muted/boosted 0–200%. A spotlighted CAMERA has no
  // separate audio track of its own: that peer's mic is already fully routed
  // through their (always-rendered) filmstrip tile via usePeerAudioGraph, so
  // building a second graph here would double-play their voice. The <video>
  // element below is unconditionally muted for both kinds; audio for a remote
  // screen share plays via this graph, and audio for a remote camera plays via
  // the filmstrip tile only. It sources the audio track alone: createMediaStreamSource
  // throws on a stream with none, and a share sent without audio has none.
  const screenAudioVolume = screenAudioLevel === undefined ? undefined : selfDeafened ? 0 : screenAudioLevel;
  const routeScreenAudio = !isSelf && kind === 'screen';
  useAudioGraph({ stream: audioOnlyStream, active: routeScreenAudio, volume: screenAudioVolume });
  const hasScreenAudio = routeScreenAudio && audioOnlyStream != null;

  const label = kind === 'camera'
    ? (isSelf ? 'Your camera' : `${displayName}'s camera`)
    : (isSelf ? 'Your screen' : `${displayName}'s screen`);

  return (
    <div className="screen" style={{ '--accent': color } as React.CSSProperties} onContextMenu={onContextMenu}>
      <video
        ref={videoRef}
        className={`screen__video${isSelf && kind === 'camera' ? ' screen__video--mirror' : ''}`}
        autoPlay
        playsInline
        muted
      />
      <div className="screen__info">
        {/* The gallery's name pill plus its live icon: the icon says screen or camera. */}
        <span className="screen__label" title={label}>
          {kind === 'camera' ? <Video size={13} strokeWidth={2.5} /> : <Monitor size={13} strokeWidth={2.5} />}
          <span className="screen__label-name">{isSelf ? 'You' : displayName}</span>
        </span>
        {isSelf && watcherNames && watcherNames.length > 0 && (
          <span className="screen__watchers" title={watcherNames.join(', ')}>
            <Eye size={13} strokeWidth={2.5} />
            {watcherNames.join(', ')}
          </span>
        )}
      </div>
      {statusFlash && statusLine && (
        <div key={statusLine} className="screen__status-flash" aria-hidden>
          {statusLine}
        </div>
      )}
      <div className="tile__volume-stack">
        {fillScreen && (selfMuted || selfDeafened) && (
          <span className="screen__self-state">
            {selfMuted && <MicOff size={16} strokeWidth={2.5} />}
            {selfDeafened && <HeadphoneOff size={16} strokeWidth={2.5} />}
          </span>
        )}
        {hasScreenAudio && onScreenAudioVolumeChange && (
          <TileVolumeControl
            displayName={`${displayName}'s screen audio`}
            peerVolume={screenAudioLevel ?? 1}
            onVolumeChange={onScreenAudioVolumeChange}
            onToggleMute={onToggleScreenAudioMute}
          />
        )}
        {canTakeOffStage && (
          <button
            type="button"
            className="media-btn screen__self-action"
            onClick={unspotlight}
            title="Take off stage"
            aria-label="Take off stage"
          >
            <ArrowBigDownDash size={20} strokeWidth={2.5} />
          </button>
        )}
        {canSwitchSource && (
          <button
            type="button"
            className="media-btn screen__self-action"
            onClick={() => openModal({ kind: 'screenPicker' })}
            title="Switch source"
            aria-label="Switch source"
          >
            <ArrowLeftRight size={20} strokeWidth={2.5} />
          </button>
        )}
      </div>
      <button
        type="button"
        className="media-btn screen__fillscreen"
        onClick={onToggleFillScreen}
        title={fillScreen ? 'Exit fill screen' : 'Fill screen'}
        aria-label={fillScreen ? 'Exit fill screen' : 'Fill screen'}
      >
        {fillScreen ? <Shrink size={20} strokeWidth={2.5} /> : <Expand size={20} strokeWidth={2.5} />}
      </button>
      {onPopOut && (
        <button type="button" className="media-btn screen__popout" onClick={onPopOut} title="Pop out" aria-label="Pop out">
          <SquareArrowOutUpRight size={20} strokeWidth={2.5} />
        </button>
      )}
      {!isSelf && onLeave && (
        <button
          type="button"
          className="media-btn screen__leave"
          onClick={onLeave}
          title="Stop watching"
          aria-label="Stop watching"
        >
          <EyeOff size={20} strokeWidth={2.5} />
        </button>
      )}
    </div>
  );
}
