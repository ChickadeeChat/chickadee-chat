import type { PeerId } from '@chickadee/shared';
import { useSlice } from '../hooks/useSlice';
import type { LinkReading } from '../webrtc/linkQualityPolicy';
import { createModuleStore } from './moduleStore';

/**
 * Each linked peer's latest ping and loss, written whole by the mesh's health tick. Apart from remote media,
 * whose tiles would otherwise re-render every tick: only an open user menu and a weak link's note read it.
 */
const state = createModuleStore<Record<PeerId, LinkReading>>({});

const sameReading = (a: LinkReading | undefined, b: LinkReading | undefined): boolean =>
  a === b || (!!a && !!b && a.rttMs === b.rttMs && a.loss === b.loss);

export const writeLinkQuality = state.write;

export const useLinkQuality = (peerId: PeerId | undefined): LinkReading | undefined =>
  useSlice(state.subscribe, state.read, (s) => (peerId ? s[peerId] : undefined), sameReading);
