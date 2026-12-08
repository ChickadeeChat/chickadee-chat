import { memo } from 'react';
import { usePresence } from '../hooks/usePresence';
import { useSetting } from '../hooks/useSetting';
import { useWatching } from '../hooks/useVideoSubscriptions';
import { useRole } from '../lib/roles';
import { usePeerVolume } from '../lib/peerVolumes';
import { useKeyGate } from '../lib/personReach';
import { useDeafened } from '../lib/deafen';
import { isWatchable } from '../lib/videoSubscriptions';
import { useRemoteMedia } from '../lib/remoteMedia';
import { resolveAccentColor } from '../lib/userColors';
import { statusLineOf } from '../lib/customStatus';
import { ParticipantTile, type ParticipantTileProps } from './ParticipantTile';

/** What App decides for a remote tile; the peer's own fields and the stage come from presence, its media from Remote media, our Watch from the subscription list, the key gate from `useKeyGate`, the listener's preferences from settings. */
type PeerTileProps = Omit<
  ParticipantTileProps,
  | 'displayName'
  | 'isSelf'
  | 'muted'
  | 'speaking'
  | 'cameraOn'
  | 'color'
  | 'avatarUrl'
  | 'deafened'
  | 'watchable'
  | 'sharingScreen'
  | 'userId'
  | 'statusEmoji'
  | 'statusText'
  | 'statusGame'
  | 'statusOther'
  | 'presenceStatus'
  | 'volume'
  | 'peerVolume'
  | 'normalize'
  | 'soundboardMuted'
  | 'role'
  | 'subscribed'
  | 'onStage'
  | 'cameraStream'
  | 'cameraVideoId'
  | 'cameraAudioId'
  | 'connectionState'
  | 'health'
  | 'weak'
  | 'keyGate'
> & {
  peerId: string;
};

/**
 * One remote participant's tile. It selects its own peer, and the reducer keeps
 * every other peer's object as it was, so a speaking edge re-renders this tile alone.
 * It also selects its own media, so a link event re-renders that tile alone. A carried
 * peer's last known state stands in until it arrives on the new signaling server; presence wins once it has.
 */
export const PeerTile = memo(function PeerTile(props: PeerTileProps) {
  const deafened = useDeafened(); // silences every peer whatever their level
  const media = useRemoteMedia((s) => s.media[props.peerId]);
  const carried = useRemoteMedia((s) => s.carried.find((c) => c.id === props.peerId));
  const peer = usePresence((s) => s.peers.find((p) => p.id === props.peerId)) ?? carried;
  const [normalize] = useSetting('normalizeVoices');
  const [soundboardMutedUsers] = useSetting('soundboardMutedUsers');
  const [weakLinkWarnings] = useSetting('weakLinkWarnings');
  const level = usePeerVolume('voice', peer?.userId ?? '');
  const role = useRole(peer?.userId ?? '');
  const subscribed = useWatching(peer?.userId ?? '');
  const onStage = usePresence((s) => (s.spotlightHolderId === props.peerId ? s.spotlightKind : null));
  const keyGate = useKeyGate(props.peerId);
  if (!peer) return null;
  const line = statusLineOf(peer.customStatus, peer.playing);
  return (
    <ParticipantTile
      {...props}
      cameraStream={media?.cameraStream ?? null}
      cameraVideoId={media?.cameraVideoId ?? null}
      cameraAudioId={media?.cameraAudioId ?? null}
      connectionState={media?.connectionState ?? 'new'}
      health={media?.health ?? 'ok'}
      weak={weakLinkWarnings && (media?.weak ?? false)}
      subscribed={subscribed}
      keyGate={keyGate}
      onStage={onStage}
      volume={deafened ? 0 : level}
      peerVolume={level}
      normalize={normalize}
      soundboardMuted={soundboardMutedUsers.includes(peer.userId)}
      isSelf={false}
      role={role}
      displayName={peer.displayName}
      muted={peer.muted}
      speaking={peer.speaking}
      cameraOn={peer.cameraOn}
      color={resolveAccentColor(peer.accentColor, peer.userId)}
      avatarUrl={peer.avatarDataUrl ?? null}
      deafened={peer.deafened}
      watchable={isWatchable(peer)}
      sharingScreen={!!peer.screenStreamId}
      userId={peer.userId}
      statusEmoji={line.emoji}
      statusText={line.text}
      statusGame={line.game}
      statusOther={line.other}
      presenceStatus={peer.status}
    />
  );
});
