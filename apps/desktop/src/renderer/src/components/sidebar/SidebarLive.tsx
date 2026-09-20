import { ScreenShareOff, VideoOff, Play } from 'lucide-react';
import { sanitizeAvatarDataUrl } from '@chickadee/shared';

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
  const selfLabel = selfScreen
    ? selfCamera
      ? 'Screen + camera'
      : 'Sharing screen'
    : selfCamera
      ? 'Camera on'
      : '';

  if (!selfLabel && !stageName) return null;

  const stageAvatar = sanitizeAvatarDataUrl(stageAvatarUrl);

  return (
    <div className="sidebar__live">
      {selfLabel && (
        <div className="live-row live-row--self">
          <span className="live-row__dot" />
          <span className="live-row__label">{selfLabel}</span>
          {selfScreen && (
            <button
              className="room-row__mini-btn room-row__mini-btn--danger"
              onClick={onStopScreen}
              title="Stop sharing"
              aria-label="Stop sharing"
            >
              <ScreenShareOff size={14} />
            </button>
          )}
          {selfCamera && (
            <button
              className="room-row__mini-btn room-row__mini-btn--danger"
              onClick={onStopCamera}
              title="Turn camera off"
              aria-label="Turn camera off"
            >
              <VideoOff size={14} />
            </button>
          )}
        </div>
      )}
      {stageName && (
        <button
          className="live-row live-row--watch"
          onClick={onWatch}
          title={`Watch ${stageName}`}
        >
          <span
            className="avatar avatar--sm"
            style={stageAvatar ? undefined : { background: stageColor }}
          >
            {stageAvatar ? <img src={stageAvatar} alt="" /> : stageName.charAt(0).toUpperCase()}
          </span>
          <span className="live-row__label">{stageName} is streaming</span>
          <Play className="live-row__play" size={13} strokeWidth={2.5} fill="currentColor" />
        </button>
      )}
    </div>
  );
}
