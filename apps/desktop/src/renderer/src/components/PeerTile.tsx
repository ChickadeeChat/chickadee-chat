import { memo } from 'react';
import { usePresence } from '../hooks/usePresence';
import { useSetting } from '../hooks/useSetting';
import { useRole } from '../lib/roles';
import { toggleMute, usePeerVolume } from '../lib/peerVolumes';
import { resolveAccentColor } from '../lib/userColors';
import { ParticipantTile, type ParticipantTileProps } from './ParticipantTile';

/** What App decides for a remote tile; the peer's own fields come from presence, the listener's preferences from settings. */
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
  | 'screenSharing'
  | 'userId'
  | 'statusEmoji'
  | 'statusText'
  | 'volume'
  | 'peerVolume'
  | 'onToggleMute'
  | 'normalize'
  | 'soundboardMuted'
  | 'role'
> & {
  peerId: string;
  /** Our own deafen, which silences every peer whatever their level. */
  selfDeafened: boolean;
};

/**
 * One remote participant's tile. It selects its own peer, and the reducer keeps
 * every other peer's object as it was, so a speaking edge re-renders this tile alone.
 */
export const PeerTile = memo(function PeerTile({ selfDeafened, ...props }: PeerTileProps) {
  const peer = usePresence((s) => s.peers.find((p) => p.id === props.peerId));
  const [normalize] = useSetting('normalizeVoices');
  const [soundboardMutedUsers] = useSetting('soundboardMutedUsers');
  const level = usePeerVolume('voice', peer?.userId ?? '');
  const role = useRole(peer?.userId ?? '');
  if (!peer) return null;
  return (
    <ParticipantTile
      {...props}
      volume={selfDeafened ? 0 : level}
      peerVolume={level}
      onToggleMute={() => toggleMute('voice', peer.userId)}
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
      screenSharing={!!peer.screenStreamId}
      userId={peer.userId}
      statusEmoji={peer.customStatus?.emoji ?? ''}
      statusText={peer.customStatus?.text ?? ''}
    />
  );
});
