import { Eye, EyeOff } from 'lucide-react';
import type { StageHolder } from '../hooks/useStage';
import { Avatar } from './Avatar';
import { contextMenuAnchor } from './ContextMenu';
import { useOwnCustomStatus } from '../hooks/useCustomStatus';
import { usePresence } from '../hooks/usePresence';
import { formatStatusLine, statusLineOf } from '../lib/customStatus';
import { usePlaying } from '../lib/playing';
import { setVolume, toggleMute, usePeerVolume } from '../lib/peerVolumes';
import type { StageView } from '../lib/stage';
import { popOutStage } from '../lib/stageWindow';
import { openUserMenu } from '../lib/userMenu';
import { joinVideo, leaveVideo } from '../lib/videoSubscriptions';
import { ScreenView } from './ScreenView';

interface StageProps {
  view: StageView;
  stream: MediaStream | null;
  holder: StageHolder;
  fillScreen: boolean;
  onToggleFillScreen: () => void;
  selfMuted: boolean;
  selfDeafened: boolean;
  windowVisible: boolean;
  watcherNames: string[];
  /** In the stage window: no Pop out, and no right-click menu, which would open in the main window. */
  inWindow?: boolean;
}

/** The stage slot: the holder's stream, a Watch offer, or the wait for a subscribed stream with Stop watching. */
export function Stage({
  view,
  stream,
  holder,
  fillScreen,
  onToggleFillScreen,
  selfMuted,
  selfDeafened,
  windowVisible,
  watcherNames,
  inWindow = false,
}: StageProps): React.JSX.Element {
  const screenAudioLevel = usePeerVolume('screen', holder.userId);
  const peerStatusLine = usePresence((s) => {
    const p = s.peers.find((q) => q.id === holder.peerId);
    const line = statusLineOf(p?.customStatus, p?.playing);
    return formatStatusLine(line.emoji, line.text);
  });
  const { customStatus: ownStatus } = useOwnCustomStatus();
  const ownLine = statusLineOf(ownStatus, usePlaying((s) => s.playing));
  const statusLine = holder.self ? formatStatusLine(ownLine.emoji, ownLine.text) : peerStatusLine;
  const onContextMenu =
    !holder.self && !inWindow
      ? (e: React.MouseEvent) => {
          e.preventDefault();
          const p = contextMenuAnchor(e);
          openUserMenu(holder.userId, holder.name, p.x, p.y);
        }
      : undefined;
  if (view.show === 'stream') {
    // Screen-share audio is independent of voice volume; a camera has no separate audio track.
    const remoteScreen = !view.self && view.kind === 'screen';
    return (
      <ScreenView
        key={`stage-${holder.peerId}`}
        displayName={holder.name}
        color={holder.color}
        isSelf={view.self}
        statusLine={statusLine}
        kind={view.kind}
        stream={stream}
        windowVisible={windowVisible}
        watcherNames={view.self ? watcherNames : undefined}
        screenAudioLevel={remoteScreen ? screenAudioLevel : undefined}
        onScreenAudioVolumeChange={remoteScreen ? (v) => setVolume('screen', holder.userId, v) : undefined}
        onToggleScreenAudioMute={remoteScreen ? () => toggleMute('screen', holder.userId) : undefined}
        onLeave={!view.self ? () => leaveVideo(holder.userId) : undefined}
        onContextMenu={onContextMenu}
        canTakeOffStage={view.self && view.kind === 'camera'}
        canSwitchSource={view.self && view.kind === 'screen' && !inWindow}
        fillScreen={fillScreen}
        onToggleFillScreen={onToggleFillScreen}
        onPopOut={inWindow ? undefined : popOutStage}
        selfMuted={selfMuted}
        selfDeafened={selfDeafened}
      />
    );
  }

  return (
    <div className="screen stage__placeholder" onContextMenu={onContextMenu}>
      <div className="stage__placeholder-body">
        <Avatar name={holder.name} color={holder.color} avatarUrl={holder.avatarUrl} size="lg" alt={holder.name} />
        {view.show === 'watch' ? (
          <>
            <p>{holder.name} is streaming</p>
            <button className="btn btn--primary" onClick={() => joinVideo(holder.userId)}>
              <Eye size={16} /> Watch
            </button>
          </>
        ) : (
          <>
            <p>Connecting to {holder.name}&apos;s {view.kind}…</p>
            <button className="btn btn--danger-soft" onClick={() => leaveVideo(holder.userId)}>
              <EyeOff size={16} /> Stop watching
            </button>
          </>
        )}
      </div>
    </div>
  );
}
