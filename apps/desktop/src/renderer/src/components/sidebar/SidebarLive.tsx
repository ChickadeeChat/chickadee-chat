import { ScreenShareOff, VideoOff, Play } from 'lucide-react';
import { useStageHolder } from '../../hooks/useStage';
import { initialOf } from '../../lib/initialOf';
import { writeSetting } from '../../lib/settings';
import { joinVideo } from '../../lib/videoSubscriptions';

interface SidebarLiveProps {
  /** We're screen-sharing right now. */
  selfScreen: boolean;
  selfCamera: boolean;
  onStopScreen: () => void;
  onStopCamera: () => void;
}

function StopRow({ label, Icon, onClick }: { label: string; Icon: typeof VideoOff; onClick: () => void }): React.JSX.Element {
  return (
    <button className="live-row live-row--stop" onClick={onClick} title={label}>
      <span className="live-row__label">{label}</span>
      <Icon className="live-row__icon" size={14} />
    </button>
  );
}

/** Compact-dock strip: what's live right now, and the controls for it. The dock
 *  hides the stage and the Control Bar, so without this a docked user can't see
 *  that they're broadcasting, can't stop it, and can't discover a peer's share.
 *  Renders nothing when nothing is live. */
export function SidebarLive({
  selfScreen,
  selfCamera,
  onStopScreen,
  onStopCamera,
}: SidebarLiveProps): React.JSX.Element | null {
  const { holder } = useStageHolder();
  const peer = holder && !holder.self ? holder : null;
  if (!selfScreen && !selfCamera && !peer) return null;

  // Leaving the dock is not a convenience: it broadcasts wantsVideo:false, so
  // senders pause our video and there is nothing to render until we're out.
  const watch = (): void => {
    if (!peer) return;
    joinVideo(peer.userId);
    writeSetting('compactMode', false);
  };

  return (
    <div className="sidebar__live">
      {selfScreen && <StopRow label="Stop sharing screen" Icon={ScreenShareOff} onClick={onStopScreen} />}
      {selfCamera && <StopRow label="Stop sharing camera" Icon={VideoOff} onClick={onStopCamera} />}
      {peer && (
        <button
          className="live-row live-row--watch"
          onClick={watch}
          title={`Watch ${peer.name}`}
        >
          <span
            className="avatar avatar--md"
            style={peer.avatarUrl ? undefined : { background: peer.color }}
          >
            {peer.avatarUrl ? <img src={peer.avatarUrl} alt="" /> : initialOf(peer.name)}
          </span>
          <span className="live-row__label">{peer.name} is streaming</span>
          <Play className="live-row__icon" size={13} strokeWidth={2.5} fill="currentColor" />
        </button>
      )}
    </div>
  );
}
