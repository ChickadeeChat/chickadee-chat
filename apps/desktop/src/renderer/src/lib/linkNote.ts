import type { PeerId } from '@chickadee/shared';
import { useSetting } from '../hooks/useSetting';
import type { HealthUi } from '../webrtc/connectionHealthPolicy';
import { useKeyGate } from './personReach';
import { useRemoteMedia } from './remoteMedia';

export type LinkNote = 'key-ours' | 'key-theirs' | 'unreachable' | 'lost' | 'reconnecting' | 'connecting' | 'closed' | 'weak';

/** What a remote peer's tile says about its link, highest first: a missing Space key, then the monitor's health (a pc can read connected while its media is dead), then the raw state, then a weak link. */
export function linkNoteOf(link: {
  keyGate: 'ours' | 'theirs' | undefined;
  health: HealthUi;
  connectionState: RTCPeerConnectionState;
  weak: boolean;
}): LinkNote | null {
  if (link.keyGate) return link.keyGate === 'ours' ? 'key-ours' : 'key-theirs';
  if (link.health === 'unreachable') return 'unreachable';
  if (link.health === 'failed') return 'lost';
  if (link.health === 'recovering') return 'reconnecting';
  switch (link.connectionState) {
    case 'new':
    case 'connecting':
      return 'connecting';
    case 'disconnected':
      return 'reconnecting';
    case 'failed':
      return 'lost';
    case 'closed':
      return 'closed';
    default:
      return link.weak ? 'weak' : null;
  }
}

/** A remote peer's link note; null without a peer id. Re-renders only when the note changes. */
export function useLinkNote(peerId: PeerId | undefined): LinkNote | null {
  // '' names no peer, so someone outside our room reads no gate.
  const keyGate = useKeyGate(peerId ?? '');
  const [weakLinkWarnings] = useSetting('weakLinkWarnings');
  return useRemoteMedia((s) => {
    if (!peerId) return null;
    const m = s.media[peerId];
    return linkNoteOf({
      keyGate,
      health: m?.health ?? 'ok',
      connectionState: m?.connectionState ?? 'new',
      weak: weakLinkWarnings && (m?.weak ?? false),
    });
  });
}
