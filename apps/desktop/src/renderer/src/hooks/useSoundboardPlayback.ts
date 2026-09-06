import { useCallback, useEffect, useRef } from 'react';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import {
  canPlayTrigger,
  canTriggerLocally,
  isSenderMuted,
  isTriggerAdvertised,
  prunePendingTriggers,
  pruneTriggerTimes,
  shouldAcceptTrigger,
  takePendingTrigger,
  type PendingTrigger,
} from '../lib/soundboardTriggers';
import { clearDecodedCache, playClip, type SoundboardClipSource } from '../lib/soundboardPlayer';
import { pickNoteGlyph } from '../lib/floatReactions';
import { resolveAccentColor } from '../lib/userColors';
import type { FloatParticles } from './useFloatParticles';

export interface SoundboardPlaybackArgs {
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  send: (message: ClientMessage) => void;
  enabled: boolean;
  volume: number;
  /** Live per-peer volume map (peer.id -> volume), the same one usePeerVolumes exposes; volume <= 0 means silenced. */
  volumes: Record<string, number>;
  /** Custom clips specifically — when false, inbound `source: 'custom'` triggers are dropped; presets are unaffected. */
  customEnabled: boolean;
  /** Room peers — a custom trigger's clipId must appear in SOME live manifest (see isTriggerAdvertised). */
  peers: Peer[];
  /**
   * This device's own active clips. The room roster excludes self, so without
   * these a peer triggering one of THIS user's clips would be dropped here.
   * Same set that gates serving in useSoundboardSync.
   */
  activeOwnHashes: ReadonlySet<string>;
  /** Local user's effective accent color, for the note our own triggers raise. */
  selfColor: string;
  /**
   * Spawns a floating particle off a peer's avatar — how a clip gets visibly
   * attributed to the person who fired it. Shared with chat reactions
   * (useFloatParticles), which also handles the minimized-window skip.
   */
  spawnFloat: FloatParticles['spawn'];
}

export interface SoundboardPlayback {
  /** Plays a clip locally immediately (optimistic, no network wait) and broadcasts the trigger. */
  triggerClip: (source: SoundboardClipSource, clipId: string) => void;
}

/**
 * Which gate applies to which path is deliberate. Concurrency applies to BOTH —
 * rapid-clicking your own tiles shouldn't stack sound any more than a spammy
 * peer. The per-peer cooldown and the mute gate are INBOUND-only: there is no
 * "peer" to key a self-cooldown on, and a peer silenced by per-tile volume
 * should be inaudible everywhere, including their soundboard hits.
 *
 * A custom trigger must name a clip SOMEONE in the room currently advertises —
 * "someone", not the sender: the panel exists to fire other people's sounds, so
 * binding it to the sender dropped every cross-peer trigger.
 *
 * Every path that actually plays raises a floating note off the sender's avatar,
 * so a clip is attributable rather than anonymous noise. The spawn sits AFTER
 * every gate: a visual for a sound nobody hears is worse than no visual.
 */
export function useSoundboardPlayback({
  subscribe,
  send,
  enabled,
  volume,
  volumes,
  customEnabled,
  peers,
  activeOwnHashes,
  selfColor,
  spawnFloat,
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
  const activeOwnHashesRef = useRef(activeOwnHashes);
  enabledRef.current = enabled;
  volumeRef.current = volume;
  volumesRef.current = volumes;
  customEnabledRef.current = customEnabled;
  peersRef.current = peers;
  activeOwnHashesRef.current = activeOwnHashes;

  /** Presses waiting on bytes, keyed by clip hash. See PENDING_TRIGGER_TTL_MS. */
  const pendingTriggersRef = useRef<Map<string, PendingTrigger>>(new Map());

  const play = useCallback(
    (source: SoundboardClipSource, clipId: string): Promise<boolean> => {
      activeVoicesRef.current += 1;
      return playClip(clipId, source, volumeRef.current, () => {
        activeVoicesRef.current = Math.max(0, activeVoicesRef.current - 1);
      });
    },
    [],
  );

  /** The note is the sender's identity colour, matching their tile and sidebar row. */
  const spawnNoteFor = useCallback(
    (fromPeerId: string) => {
      const peer = peersRef.current.find((p) => p.id === fromPeerId);
      spawnFloat(
        pickNoteGlyph(Math.random()),
        fromPeerId,
        'note',
        peer ? resolveAccentColor(peer.accentColor, peer.userId) : undefined,
      );
    },
    [spawnFloat],
  );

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
      if (
        msg.source === 'custom' &&
        !isTriggerAdvertised(msg.clipId, peersRef.current, activeOwnHashesRef.current)
      ) {
        return;
      }
      if (isSenderMuted(msg.from, volumesRef.current)) return;
      const now = Date.now();
      if (!shouldAcceptTrigger(msg.from, now, lastTriggerAtByPeerRef.current)) return;
      // Prune before writing: keys are session ids, reminted on every reconnect,
      // so the map would otherwise accumulate one dead entry per peer blip.
      pruneTriggerTimes(lastTriggerAtByPeerRef.current, now);
      lastTriggerAtByPeerRef.current[msg.from] = now;
      if (!canPlayTrigger(activeVoicesRef.current)) return;
      const { source, clipId, from } = msg;
      void play(source, clipId).then((played) => {
        // Sync is a background pull, so a peer can fire a clip before this
        // device holds it. Hold the press for its bytes rather than dropping
        // it — the note has already spawned, so silence here reads as broken.
        if (!played && source === 'custom') {
          const at = Date.now();
          prunePendingTriggers(pendingTriggersRef.current, at);
          pendingTriggersRef.current.set(clipId, { fromPeerId: from, at });
        }
      });
      spawnNoteFor(from);
    });
  }, [subscribe, play, spawnNoteFor]);

  // The one moment a press that found no bytes can still be honoured. Re-runs
  // every gate the arrival could have invalidated — the clip may have been
  // retracted, or its sender silenced, in the seconds it took to land — but not
  // the per-peer cooldown, which that press already passed.
  useEffect(() => {
    return window.chickadee?.soundboard.cache.onAdded((hash) => {
      const pending = takePendingTrigger(pendingTriggersRef.current, hash, Date.now());
      if (!pending || !enabledRef.current || !customEnabledRef.current) return;
      if (isSenderMuted(pending.fromPeerId, volumesRef.current)) return;
      if (!isTriggerAdvertised(hash, peersRef.current, activeOwnHashesRef.current)) return;
      if (!canPlayTrigger(activeVoicesRef.current)) return;
      void play('custom', hash);
      spawnNoteFor(pending.fromPeerId);
    });
  }, [play, spawnNoteFor]);

  const triggerClip = useCallback(
    (source: SoundboardClipSource, clipId: string) => {
      if (!enabled || !canPlayTrigger(activeVoicesRef.current)) return;
      // Rate gate lives HERE, not in the panel: hotkeys and MIDI pads are
      // call sites with no tile to grey out, and without this a held or
      // mashed pad would flood the room. A ref, not state — App-level state
      // would re-render the whole tree twice per trigger.
      const now = Date.now();
      if (!canTriggerLocally(now, lastLocalTriggerAtRef.current)) return;
      lastLocalTriggerAtRef.current = now;
      void play(source, clipId);
      // The server never echoes a trigger back to its sender, so this is the
      // only self path — and the only confirmation a hotkey or MIDI pad gets,
      // neither of which has a panel tile to grey out.
      spawnFloat(pickNoteGlyph(Math.random()), 'self', 'note', selfColor);
      send({ type: 'soundboard-trigger', source, clipId });
    },
    [enabled, play, send, selfColor, spawnFloat],
  );

  return { triggerClip };
}
