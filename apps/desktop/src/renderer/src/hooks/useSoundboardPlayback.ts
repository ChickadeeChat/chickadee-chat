import { useCallback, useEffect, useRef } from 'react';
import type { ClientMessage, Peer, ServerMessage } from '@chickadee/shared';
import {
  canPlayTrigger,
  canTriggerLocally,
  isSenderMuted,
  isTriggerAdvertised,
  pruneTriggerTimes,
  shouldAcceptTrigger,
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
 * name a clip SOMEONE in the room currently advertises (isTriggerAdvertised),
 * which is what makes retracting a category actually stop peers replaying its
 * clips. Note "someone", not "the sender": the popover exists to fire other
 * people's sounds, so binding it to the sender dropped every cross-peer
 * trigger — see that function for the full account.
 *
 * Every path that actually plays also raises a floating note off the sender's
 * avatar, so a clip is attributable to a person rather than arriving as
 * anonymous noise. The spawn deliberately sits AFTER every gate on both paths:
 * a trigger dropped for mute, cooldown or concurrency makes no sound, and a
 * visual for a sound nobody hears is worse than no visual at all.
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
      play(msg.source, msg.clipId);
      // Tint the note with the sender's own accent — the same rule every other
      // per-peer surface applies, so the note matches their tile and sidebar row.
      const peer = peersRef.current.find((p) => p.id === msg.from);
      spawnFloat(
        pickNoteGlyph(Math.random()),
        msg.from,
        'note',
        peer ? resolveAccentColor(peer.accentColor, peer.userId) : undefined,
      );
    });
  }, [subscribe, play, spawnFloat]);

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
      // The server never echoes a trigger back to its sender, so this is the
      // only self path — and the only confirmation a hotkey or MIDI pad gets,
      // neither of which has a popover tile to grey out.
      spawnFloat(pickNoteGlyph(Math.random()), 'self', 'note', selfColor);
      send({ type: 'soundboard-trigger', source, clipId });
    },
    [enabled, play, send, selfColor, spawnFloat],
  );

  return { triggerClip };
}
