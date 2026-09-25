import { useCallback, useEffect, useRef } from 'react';
import type { NonMirrorMessage, Peer, ServerMessage } from '@chickadee/shared';
import {
  canPlayTrigger,
  isSenderMuted,
  isTriggerAdvertised,
  prunePendingTriggers,
  pruneRateStates,
  takeClipSlot,
  takePendingTrigger,
  takeToken,
  CLIP_REPEAT_INBOUND_MS,
  CLIP_REPEAT_LOCAL_MS,
  LOCAL_TRIGGER_POLICY,
  PEER_TRIGGER_POLICY,
  type PendingTrigger,
  type RateState,
} from '../lib/soundboardTriggers';
import { clearDecodedCache, playClip, type SoundboardClipSource } from '../lib/soundboardPlayer';
import { clipRef } from '../lib/soundboardRefs';
import { pickNoteGlyph } from '../lib/floatReactions';
import { resolveAccentColor } from '../lib/userColors';
import type { FloatParticles } from './useFloatParticles';

export interface SoundboardPlaybackArgs {
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  send: (message: NonMirrorMessage) => void;
  enabled: boolean;
  volume: number;
  /** Stable userIds whose triggers this client drops (soundboardMutedUsers). Audio only — their clips still sync. */
  mutedUserIds: readonly string[];
  /** Server-side moderation: this client is muted in its room, or the room's soundboard is off. Blocks the LOCAL path too. */
  blocked: boolean;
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

/** The board-wide rest (the token bucket), keyed apart from any clip's own ref. */
export const BOARD_REST = 'board';

export interface SoundboardPlayback {
  /** Plays a clip locally immediately (optimistic, no network wait) and broadcasts the trigger. */
  triggerClip: (source: SoundboardClipSource, clipId: string) => void;
  /**
   * Every rest the gates START, as `(key, untilMs)` — `BOARD_REST` for the
   * bucket, a `clipRef` for the repeat gate.
   *
   * PUSHED rather than returned from `triggerClip`, because the caller is not
   * the only thing that consumes a gate: a hotkey, a MIDI pad and an INBOUND
   * peer trigger all spend the same buckets, and the repeat map is deliberately
   * shared with peers. A panel inferring rests from its own clicks therefore
   * showed tiles as ready that the gate would refuse — worst in exactly the busy
   * room the greyout is for. Subscribing is also what keeps this out of App
   * state, so a trigger still costs no render above the panel.
   */
  subscribeRests: (listener: (key: string, untilMs: number) => void) => () => void;
}

/**
 * Which gate applies to which path is deliberate. Concurrency and the per-clip
 * repeat gate apply to BOTH — rapid-clicking your own tiles shouldn't stack
 * sound any more than a spammy peer, and the repeat map is deliberately SHARED
 * so a clip a peer just fired is resting for you too. The per-peer rate limit
 * and the mute gate are INBOUND-only: there is no "peer" to key a self-limit
 * on, and a peer this user has muted should be inaudible whoever is listening.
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
  mutedUserIds,
  blocked,
  customEnabled,
  peers,
  activeOwnHashes,
  selfColor,
  spawnFloat,
}: SoundboardPlaybackArgs): SoundboardPlayback {
  const activeVoicesRef = useRef(0);
  const localRateRef = useRef<RateState | undefined>(undefined);
  /** Keyed on the stable userId, never msg.from — see the inbound handler. */
  const peerRatesRef = useRef<Record<string, RateState>>({});
  // Refs so the subscribe effect below never needs to re-subscribe on a
  // setting change (mirrors useStageSpotlight/useSfxEvents's live-ref pattern).
  const enabledRef = useRef(enabled);
  const volumeRef = useRef(volume);
  const mutedUserIdsRef = useRef(mutedUserIds);
  const customEnabledRef = useRef(customEnabled);
  const peersRef = useRef(peers);
  const activeOwnHashesRef = useRef(activeOwnHashes);
  enabledRef.current = enabled;
  volumeRef.current = volume;
  mutedUserIdsRef.current = mutedUserIds;
  customEnabledRef.current = customEnabled;
  peersRef.current = peers;
  activeOwnHashesRef.current = activeOwnHashes;

  /**
   * Last play time per clip, shared by the inbound and local paths — that
   * sharing IS the repeat gate: your press and a peer's consume one slot.
   */
  const lastPlayedRef = useRef<Map<string, number>>(new Map());

  const restListenersRef = useRef<Set<(key: string, untilMs: number) => void>>(new Set());
  const emitRest = useCallback((key: string, untilMs: number) => {
    for (const listener of restListenersRef.current) listener(key, untilMs);
  }, []);
  const subscribeRests = useCallback((listener: (key: string, untilMs: number) => void) => {
    restListenersRef.current.add(listener);
    return () => {
      restListenersRef.current.delete(listener);
    };
  }, []);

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
      // Keyed on the stable userId, NEVER on `from`: the server remints a
      // session id on every socket, so a session-keyed bucket is refilled at
      // will by reconnecting. Falls back to the session id for a sender not on
      // the roster yet, which is no worse than keying on it throughout.
      const rateKey = peersRef.current.find((p) => p.id === msg.from)?.userId ?? msg.from;
      if (isSenderMuted(rateKey, mutedUserIdsRef.current)) return;
      const now = Date.now();
      // Ahead of the bucket: a repeat that will not sound should not cost the
      // sender a token they could have spent on a different clip.
      const inboundRef = clipRef(msg.source, msg.clipId);
      const inboundSlot = takeClipSlot(lastPlayedRef.current, inboundRef, now, CLIP_REPEAT_INBOUND_MS);
      if (!inboundSlot.ok) return;
      // A peer's press rests the clip HERE too, so say so: this is the case a
      // click-derived greyout could never see. For the LOCAL window, not the
      // inbound one: the rest promises when OUR press is accepted, and the local
      // gate measures that from this same stamp.
      emitRest(inboundRef, now + CLIP_REPEAT_LOCAL_MS);
      const rate = takeToken(peerRatesRef.current[rateKey], now, PEER_TRIGGER_POLICY);
      if (!rate.ok) return;
      // Prune before writing, or the map holds an entry per peer ever heard
      // from for the lifetime of the app.
      pruneRateStates(peerRatesRef.current, now, PEER_TRIGGER_POLICY);
      peerRatesRef.current[rateKey] = rate.state;
      if (!canPlayTrigger(activeVoicesRef.current)) return;
      const { source, clipId, from } = msg;
      void play(source, clipId).then((played) => {
        // Sync is a background pull, so a peer can fire a clip before this
        // device holds it. Hold the press for its bytes rather than dropping
        // it — the note has already spawned, so silence here reads as broken.
        if (!played && source === 'custom') {
          const at = Date.now();
          prunePendingTriggers(pendingTriggersRef.current, at);
          pendingTriggersRef.current.set(clipId, { fromPeerId: from, fromUserId: rateKey, at });
        }
      });
      spawnNoteFor(from);
    });
  }, [subscribe, play, spawnNoteFor, emitRest]);

  // The one moment a press that found no bytes can still be honoured. Re-runs
  // every gate the arrival could have invalidated — the clip may have been
  // retracted, or its sender silenced, in the seconds it took to land — but not
  // the per-peer rate limit, which that press already passed.
  useEffect(() => {
    return window.chickadee?.soundboard.cache.onAdded((hash) => {
      const pending = takePendingTrigger(pendingTriggersRef.current, hash, Date.now());
      if (!pending || !enabledRef.current || !customEnabledRef.current) return;
      if (isSenderMuted(pending.fromUserId, mutedUserIdsRef.current)) return;
      if (!isTriggerAdvertised(hash, peersRef.current, activeOwnHashesRef.current)) return;
      if (!canPlayTrigger(activeVoicesRef.current)) return;
      void play('custom', hash);
      spawnNoteFor(pending.fromPeerId);
    });
  }, [play, spawnNoteFor]);

  const triggerClip = useCallback(
    (source: SoundboardClipSource, clipId: string): void => {
      // `blocked` covers both server-side states. Checked locally rather than
      // left to the relay because playback here is optimistic: dropped only at
      // the server, this user would hear every clip and the room would hear none.
      if (blocked || !enabled || !canPlayTrigger(activeVoicesRef.current)) return;
      const now = Date.now();
      const ref = clipRef(source, clipId);
      // Rate gate lives HERE, not in the panel: hotkeys and MIDI pads are
      // call sites with no tile to grey out, and without this a held or
      // mashed pad would flood the room. A ref, not state — App-level state
      // would re-render the whole tree twice per trigger.
      const rate = takeToken(localRateRef.current, now, LOCAL_TRIGGER_POLICY);
      // A refused press still reports its rest, so a panel whose state has
      // drifted (a hotkey spent the token) corrects itself rather than leaving
      // a tile that looks pressable and is not.
      if (!rate.ok) return emitRest(BOARD_REST, now + rate.waitMs);
      // Against the SAME map the inbound path uses, so a clip a peer just fired
      // is resting for us too — and on the longer window, so a press we accept
      // is one every listener will accept as well.
      const slot = takeClipSlot(lastPlayedRef.current, ref, now, CLIP_REPEAT_LOCAL_MS);
      if (!slot.ok) return emitRest(ref, now + slot.waitMs);
      localRateRef.current = rate.state;
      void play(source, clipId);
      // The server never echoes a trigger back to its sender, so this is the
      // only self path — and the only confirmation a hotkey or MIDI pad gets,
      // neither of which has a panel tile to grey out.
      spawnFloat(pickNoteGlyph(Math.random()), 'self', 'note', selfColor);
      send({ type: 'soundboard-trigger', source, clipId });
      emitRest(BOARD_REST, now + rate.waitMs);
      emitRest(ref, now + slot.waitMs);
    },
    [blocked, enabled, play, send, selfColor, spawnFloat, emitRest],
  );

  return { triggerClip, subscribeRests };
}
