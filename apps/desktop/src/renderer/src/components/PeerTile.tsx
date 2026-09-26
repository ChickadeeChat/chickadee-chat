import { memo } from 'react';
import { usePresence } from '../hooks/usePresence';
import { resolveAccentColor } from '../lib/userColors';
import { resolveCustomStatus } from '../lib/customStatus';
import { ParticipantTile, type ParticipantTileProps } from './ParticipantTile';

/** What App decides for a remote tile; the peer's own fields come from presence. */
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
> & { peerId: string };

/**
 * One remote participant's tile. It selects its own peer, and the reducer keeps
 * every other peer's object as it was, so a speaking edge re-renders this tile alone.
 */
export const PeerTile = memo(function PeerTile(props: PeerTileProps) {
  const peer = usePresence((s) => s.peers.find((p) => p.id === props.peerId));
  if (!peer) return null;
  // Re-validated before render, like the accent: a Space may point at ANY signaling URL.
  const status = resolveCustomStatus(peer.customStatus);
  return (
    <ParticipantTile
      {...props}
      isSelf={false}
      displayName={peer.displayName}
      muted={peer.muted}
      speaking={peer.speaking}
      cameraOn={peer.cameraOn}
      color={resolveAccentColor(peer.accentColor, peer.userId)}
      avatarUrl={peer.avatarDataUrl ?? null}
      deafened={peer.deafened}
      screenSharing={!!peer.screenStreamId}
      userId={peer.userId}
      statusEmoji={status?.emoji ?? ''}
      statusText={status?.text ?? ''}
    />
  );
});
