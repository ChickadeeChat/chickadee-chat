import { useSetting } from '../hooks/useSetting';
import { readSetting, store, writeSetting } from './settings';
import { playCue } from './sfx';

export type VolumeKind = 'voice' | 'screen';

const KEYS = { voice: 'peerVolumes', screen: 'peerScreenVolumes' } as const;

// Pre-mute levels, session-only; kind + userId so voice and screen never share one.
const remembered = new Map<string, number>();
const slot = (kind: VolumeKind, userId: string): string => `${kind}:${userId}`;

export function setVolume(kind: VolumeKind, userId: string, volume: number): void {
  (kind === 'voice' ? store.setPeerVolume : store.setPeerScreenVolume)(userId, volume);
}

/** Silence IS volume 0; the next toggle restores the level it replaced. */
export function toggleMute(kind: VolumeKind, userId: string): void {
  const cur = readSetting(KEYS[kind])[userId] ?? 1;
  if (cur > 0) {
    remembered.set(slot(kind, userId), cur);
    setVolume(kind, userId, 0);
  } else {
    setVolume(kind, userId, remembered.get(slot(kind, userId)) ?? 1);
  }
  if (kind === 'voice') playCue('mute-other');
}

/** Forgets every saved level, the one way to find a peer silenced by a stray click months ago. */
export function resetVolumes(): void {
  writeSetting('peerVolumes', {});
  writeSetting('peerScreenVolumes', {});
  remembered.clear();
}

/** One peer's level; re-renders only when this entry changes. */
export function usePeerVolume(kind: VolumeKind, userId: string): number {
  return useSetting(KEYS[kind], (m) => m[userId] ?? 1)[0];
}
