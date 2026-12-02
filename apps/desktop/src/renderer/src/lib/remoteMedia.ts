import { useRef, useSyncExternalStore } from 'react';
import type { PeerId } from '@chickadee/shared';
import type { HealthUi } from '../webrtc/connectionHealthPolicy';
import type { SeenPeer } from './peerBoxes';

export interface RemoteMedia {
  cameraStream: MediaStream | null;
  /**
   * Camera video shares the voice's msid, so a gated video track arriving
   * after "Watch" lands in the SAME MediaStream object: `cameraStream` keeps a
   * stable reference (the audio graph must not rebuild) while this scalar flips
   * null -> trackId so the tile knows to re-bind its <video>.
   */
  cameraVideoId: string | null;
  /**
   * The voice's track id on `cameraStream`. A voice that opens after the camera
   * joins the same stream object, and this is what rebuilds the audio graph.
   */
  cameraAudioId: string | null;
  screenStream: MediaStream | null;
  connectionState: RTCPeerConnectionState;
  /** Stats-derived: connectionState can claim 'connected' while RTP is dead. */
  health: HealthUi;
}

export interface RemoteMediaState {
  media: Record<PeerId, RemoteMedia>;
  /** Peers whose link survived a host change but who have not yet arrived on the new server, keyed by their old id. */
  carried: SeenPeer[];
}

/** What each linked peer's link brings us, and the carried peers. The mesh (hooks/usePeerMesh.ts) is the only writer. */
let state: RemoteMediaState = { media: {}, carried: [] };
const listeners = new Set<() => void>();

export function readRemoteMedia(): RemoteMediaState {
  return state;
}

export function subscribeRemoteMedia(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

interface Selection<T> {
  state: RemoteMediaState;
  select: (state: RemoteMediaState) => T;
  value: T;
}

/** One slice of remote media; its reader re-renders only when the slice changes by `isEqual`. */
export function useRemoteMedia<T>(
  select: (state: RemoteMediaState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const last = useRef<Selection<T> | null>(null);
  // Hands back the previous value while it still equals the new one: a selector
  // that builds a fresh array would otherwise re-render its reader on every write.
  const getSnapshot = (): T => {
    const prev = last.current;
    if (prev && prev.state === state && prev.select === select) return prev.value;
    const next = select(state);
    const value = prev && isEqual(prev.value, next) ? prev.value : next;
    last.current = { state, select, value };
    return value;
  };
  return useSyncExternalStore(subscribeRemoteMedia, getSnapshot);
}

function write(next: RemoteMediaState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** An updater that returns its argument changes nothing and notifies no one. */
export function setRemoteMedia(update: (prev: Record<PeerId, RemoteMedia>) => Record<PeerId, RemoteMedia>): void {
  const media = update(state.media);
  if (media !== state.media) write({ ...state, media });
}

export function setCarriedPeers(update: (prev: SeenPeer[]) => SeenPeer[]): void {
  const carried = update(state.carried);
  if (carried !== state.carried) write({ ...state, carried });
}

export function resetRemoteMedia(): void {
  write({ media: {}, carried: [] });
}
