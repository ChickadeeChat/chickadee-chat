import { ScreenShareOff, VideoOff, Play } from 'lucide-react';
import { initialOf } from '../../lib/initialOf';

interface SidebarLiveProps {
  /** We're screen-sharing right now. */
  selfScreen: boolean;
  selfCamera: boolean;
  onStopScreen: () => void;
  onStopCamera: () => void;
  /** Display name of the PEER holding the stage — '' when it's ours or free. */
  stageName: string;
  stageAvatarUrl?: string | null;
  stageColor: string;
  /** Subscribe to the stage and leave compact, in one click. */
  onWatch: () => void;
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
  stageName,
  stageAvatarUrl,
  stageColor,
  onWatch,
}: SidebarLiveProps): React.JSX.Element | null {
  if (!selfScreen && !selfCamera && !stageName) return null;

  return (
    <div className="sidebar__live">
      {selfScreen && <StopRow label="Stop sharing screen" Icon={ScreenShareOff} onClick={onStopScreen} />}
      {selfCamera && <StopRow label="Stop sharing camera" Icon={VideoOff} onClick={onStopCamera} />}
      {stageName && (
        <button
          className="live-row live-row--watch"
          onClick={onWatch}
          title={`Watch ${stageName}`}
        >
          <span
            className="avatar avatar--md"
            style={stageAvatarUrl ? undefined : { background: stageColor }}
          >
            {stageAvatarUrl ? <img src={stageAvatarUrl} alt="" /> : initialOf(stageName)}
          </span>
          <span className="live-row__label">{stageName} is streaming</span>
          <Play className="live-row__icon" size={13} strokeWidth={2.5} fill="currentColor" />
        </button>
      )}
    </div>
  );
}
