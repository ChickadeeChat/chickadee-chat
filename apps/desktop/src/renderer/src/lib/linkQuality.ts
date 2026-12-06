import type { PeerId } from '@chickadee/shared';
import { useSlice } from '../hooks/useSlice';
import type { LinkReading } from '../webrtc/linkQualityPolicy';

/**
 * Each linked peer's latest ping and loss, written whole by the mesh's health tick. Apart from remote media,
 * whose tiles would otherwise re-render every tick: only an open user menu and a weak link's note read it.
 */
let state: Record<PeerId, LinkReading> = {};
const listeners = new Set<() => void>();
const read = (): Record<PeerId, LinkReading> => state;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const sameReading = (a: LinkReading | undefined, b: LinkReading | undefined): boolean =>
  a === b || (!!a && !!b && a.rttMs === b.rttMs && a.loss === b.loss);

export function writeLinkQuality(next: Record<PeerId, LinkReading>): void {
  state = next;
  for (const listener of listeners) listener();
}

export const useLinkQuality = (peerId: PeerId | undefined): LinkReading | undefined =>
  useSlice(subscribe, read, (s) => (peerId ? s[peerId] : undefined), sameReading);
