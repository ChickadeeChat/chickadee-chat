import { Eye } from 'lucide-react';
import type { StageHolder } from '../hooks/useStage';
import { initialOf } from '../lib/initialOf';
import type { StageView } from '../lib/stage';
import { contrastInk } from '../lib/userColors';
import { joinVideo, leaveVideo } from '../lib/videoSubscriptions';
import { ScreenView } from './ScreenView';

interface StageProps {
  view: StageView;
  stream: MediaStream | null;
  holder: StageHolder;
  fillScreen: boolean;
  onToggleFillScreen: () => void;
  /** The holder's screen-audio gain; used for a remote screen only. */
  screenAudioLevel: number;
  onScreenAudioVolumeChange: (peerId: string, v: number) => void;
  onToggleScreenAudioMute: (peerId: string) => void;
  selfMuted: boolean;
  selfDeafened: boolean;
  windowVisible: boolean;
  /** Our camera on stage only. */
  onTakeOffStage: () => void;
  watcherNames: string[];
}

/** The stage slot: the holder's stream, a Watch offer, or the wait for a subscribed stream. */
export function Stage({
  view,
  stream,
  holder,
  fillScreen,
  onToggleFillScreen,
  screenAudioLevel,
  onScreenAudioVolumeChange,
  onToggleScreenAudioMute,
  selfMuted,
  selfDeafened,
  windowVisible,
  onTakeOffStage,
  watcherNames,
}: StageProps): React.JSX.Element {
  if (view.show === 'stream') {
    // Screen-share audio is independent of voice volume; a camera has no separate audio track.
    const remoteScreen = !view.self && view.kind === 'screen';
    return (
      <ScreenView
        key={`stage-${holder.peerId}`}
        displayName={holder.name}
        color={holder.color}
        isSelf={view.self}
        kind={view.kind}
        stream={stream}
        windowVisible={windowVisible}
        watcherNames={view.self ? watcherNames : undefined}
        screenAudioLevel={remoteScreen ? screenAudioLevel : undefined}
        onScreenAudioVolumeChange={remoteScreen ? (v) => onScreenAudioVolumeChange(holder.peerId, v) : undefined}
        onToggleScreenAudioMute={remoteScreen ? () => onToggleScreenAudioMute(holder.peerId) : undefined}
        onLeave={!view.self ? () => leaveVideo(holder.userId) : undefined}
        onTakeOffStage={view.self && view.kind === 'camera' ? onTakeOffStage : undefined}
        fillScreen={fillScreen}
        onToggleFillScreen={onToggleFillScreen}
        selfMuted={selfMuted}
        selfDeafened={selfDeafened}
      />
    );
  }

  return (
    <div className="screen stage__placeholder">
      <div className="stage__placeholder-body">
        <div className="avatar avatar--lg" style={holder.avatarUrl ? undefined : { background: holder.color, color: contrastInk(holder.color) }}>
          {holder.avatarUrl ? <img src={holder.avatarUrl} alt={holder.name} /> : initialOf(holder.name)}
        </div>
        {view.show === 'watch' ? (
          <>
            <p>{holder.name} is streaming</p>
            <button className="btn btn--primary" onClick={() => joinVideo(holder.userId)}>
              <Eye size={15} strokeWidth={2.5} /> Watch
            </button>
          </>
        ) : (
          <p>Connecting to {holder.name}&apos;s {view.kind}…</p>
        )}
      </div>
    </div>
  );
}
