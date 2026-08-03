import { useCallback, useEffect, useRef } from 'react';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import {
  canPlayTrigger,
  canTriggerLocally,
  isSenderMuted,
  isTriggerAdvertised,
  shouldAcceptTrigger,
} from '../lib/soundboardTriggers';
import { clearDecodedCache, playClip, type SoundboardClipSource } from '../lib/soundboardPlayer';
import { clipRef } from '../lib/soundboardRefs';

export interface SoundboardPlaybackArgs {
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  send: (message: ClientMessage) => void;
  enabled: boolean;
  volume: number;
  /** Live per-peer volume map (peer.id -> volume), the same one usePeerVolumes exposes; volume <= 0 means silenced. */
  volumes: Record<string, number>;
  /** Custom clips specifically — when false, inbound `source: 'custom'` triggers are dropped; presets are unaffected. */
  customEnabled: boolean;
  /** Room peers — a custom trigger's clipId must appear in the sender's advertised manifest (see isTriggerAdvertised). */
  peers: Peer[];
  /**
   * Called with the clip ref after a LOCAL trigger is actually accepted (past
   * the enabled/concurrency gates). Lives here rather than in the popover
   * because this is the one function every local trigger routes through —
   * popover clicks today, hotkeys and MIDI pads after. Must be a stable
   * identity: it feeds triggerClip's useCallback deps.
   */
  onTriggered?: (ref: string) => void;
}

export interface SoundboardPlayback {
  /** Plays a clip locally immediately (optimistic, no network wait) and broadcasts the trigger. */
  triggerClip: (source: SoundboardClipSource, clipId: string) => void;
}

/**
 * Plays inbound soundboard triggers and exposes the local trigger action.
 * Concurrency (canPlayTrigger) applies to BOTH paths — rapid-clicking your
 * own tiles shouldn't stack unbounded sound any more than a spammy peer
 * should. The per-peer cooldown (shouldAcceptTrigger) only makes sense for
 * the inbound path — there's no "peer" to key a self-cooldown on for your
 * own clicks, and it would just make fast, intentional clicking feel broken.
 * The local mute gate (isSenderMuted) is inbound-only for the same reason:
 * a peer silenced via per-tile volume (volume <= 0) should be inaudible
 * everywhere, including their soundboard hits, not just their mic. An
 * inbound `source: 'custom'` trigger is additionally dropped when
 * `customEnabled` is off — presets are unaffected by that gate — and must
 * name a clip the sender CURRENTLY advertises (isTriggerAdvertised), which is
 * what makes retracting a category actually stop peers replaying its clips.
 */
export function useSoundboardPlayback({
  subscribe,
  send,
  enabled,
  volume,
  volumes,
  customEnabled,
  peers,
  onTriggered,
}: SoundboardPlaybackArgs): SoundboardPlayback {
  const activeVoicesRef = useRef(0);
  const lastLocalTriggerAtRef = useRef<number | null>(null);
  const lastTriggerAtByPeerRef = useRef<Record<string, number>>({});
  // Refs so the subscribe effect below never needs to re-subscribe on a
  // setting change (mirrors useStageSpotlight/useSfxEvents's live-ref pattern).
  const enabledRef = useRef(enabled);
  const volumeRef = useRef(volume);
  const volumesRef = useRef(volumes);
  const customEnabledRef = useRef(customEnabled);
  const peersRef = useRef(peers);
  enabledRef.current = enabled;
  volumeRef.current = volume;
  volumesRef.current = volumes;
  customEnabledRef.current = customEnabled;
  peersRef.current = peers;

  const play = useCallback((source: SoundboardClipSource, clipId: string) => {
    activeVoicesRef.current += 1;
    void playClip(clipId, source, volumeRef.current, () => {
      activeVoicesRef.current = Math.max(0, activeVoicesRef.current - 1);
    });
  }, []);

  // Decoded clips are the soundboard's largest runtime cost, and the cache is
  // module-level — without this it holds megabytes for a feature the user has
  // switched off, until the app closes.
  useEffect(() => {
    if (!enabled) clearDecodedCache();
  }, [enabled]);

  // "Clear synced sounds" deletes peer clips from disk; a retained buffer would
  // otherwise keep a cleared clip playable. Deliberately drops own and preset
  // buffers too — strictly safer than being selective, and they re-decode on
  // demand. useSoundboardSync subscribes to this same channel independently for
  // its own hash sets; two listeners on one channel is fine.
  useEffect(() => {
    return window.chickadee?.soundboard.storage.onCleared(() => clearDecodedCache());
  }, []);

  useEffect(() => {
    return subscribe((msg) => {
      if (msg.type !== 'soundboard-trigger' || !enabledRef.current) return;
      if (msg.source === 'custom' && !customEnabledRef.current) return;
      if (msg.source === 'custom' && !isTriggerAdvertised(msg.from, msg.clipId, peersRef.current)) return;
      if (isSenderMuted(msg.from, volumesRef.current)) return;
      if (!shouldAcceptTrigger(msg.from, Date.now(), lastTriggerAtByPeerRef.current)) return;
      lastTriggerAtByPeerRef.current[msg.from] = Date.now();
      if (!canPlayTrigger(activeVoicesRef.current)) return;
      play(msg.source, msg.clipId);
    });
  }, [subscribe, play]);

  const triggerClip = useCallback(
    (source: SoundboardClipSource, clipId: string) => {
      if (!enabled || !canPlayTrigger(activeVoicesRef.current)) return;
      // Rate gate lives HERE, not in the popover: hotkeys and MIDI pads are
      // call sites with no tile to grey out, and without this a held or
      // mashed pad would flood the room. A ref, not state — App-level state
      // would re-render the whole tree twice per trigger.
      const now = Date.now();
      if (!canTriggerLocally(now, lastLocalTriggerAtRef.current)) return;
      lastLocalTriggerAtRef.current = now;
      play(source, clipId);
      send({ type: 'soundboard-trigger', source, clipId });
      onTriggered?.(clipRef(source, clipId));
    },
    [enabled, play, send, onTriggered],
  );

  return { triggerClip };
}
