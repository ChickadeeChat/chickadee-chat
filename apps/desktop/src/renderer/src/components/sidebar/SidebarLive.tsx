import { ScreenShareOff, VideoOff, Play } from 'lucide-react';
import { useStageHolder } from '../../hooks/useStage';
import { Avatar } from '../Avatar';
import { stopCamera, stopScreenShare, useLocalCapture } from '../../lib/localCapture';
import { writeSetting } from '../../lib/settings';
import { playCue } from '../../lib/sfx';
import { joinVideo } from '../../lib/videoSubscriptions';

function StopRow({ label, Icon, onClick }: { label: string; Icon: typeof VideoOff; onClick: () => void }): React.JSX.Element {
  return (
    <button className="list-row live-row live-row--stop" onClick={onClick} title={label}>
      <span className="live-row__label">{label}</span>
      <Icon className="live-row__icon" size={14} />
    </button>
  );
}

/** Compact-dock strip: what's live right now, and the controls for it. The dock
 *  hides the stage and the Control Bar, so without this a docked user can't see
 *  that they're broadcasting, can't stop it, and can't discover a peer's share.
 *  Renders nothing when nothing is live. */
const stopCameraPress = (): void => {
  stopCamera();
  playCue('camera-off');
};

export function SidebarLive(): React.JSX.Element | null {
  const selfScreen = useLocalCapture((s) => s.screen != null);
  const selfCamera = useLocalCapture((s) => s.camera != null);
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
      {selfScreen && <StopRow label="Stop sharing screen" Icon={ScreenShareOff} onClick={stopScreenShare} />}
      {selfCamera && <StopRow label="Stop sharing camera" Icon={VideoOff} onClick={stopCameraPress} />}
      {peer && (
        <button
          className="list-row live-row live-row--watch"
          onClick={watch}
          title={`Watch ${peer.name}`}
        >
          <Avatar name={peer.name} color={peer.color} avatarUrl={peer.avatarUrl} size="md" />
          <span className="live-row__label">{peer.name} is streaming</span>
          <Play className="live-row__icon" size={14} fill="currentColor" />
        </button>
      )}
    </div>
  );
}
