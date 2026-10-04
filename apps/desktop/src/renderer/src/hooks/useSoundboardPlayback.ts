import { useCallback, useEffect, useRef, useState } from 'react';
import type { NonMirrorMessage, ServerMessage } from '@chickadee/shared';
import { createTriggerGate, type RestListener, type TriggerConditions } from '../lib/soundboardTriggers';
import { activeVoices, clearDecodedCache, playClip, type SoundboardClipSource } from '../lib/soundboardPlayer';
import { pickNoteGlyph } from '../lib/floatReactions';
import { resolveAccentColor } from '../lib/userColors';
import { readPresence } from '../lib/presence';
import { readSetting, writeSetting } from '../lib/settings';
import { playCue } from '../lib/sfx';
import type { FloatParticles } from './useFloatParticles';

/** Silences or unsilences one user's soundboard for this client alone; their clips still sync. */
export function toggleSoundboardMute(userId: string): void {
  const muted = readSetting('soundboardMutedUsers');
  writeSetting('soundboardMutedUsers', muted.includes(userId) ? muted.filter((id) => id !== userId) : [...muted, userId]);
  playCue('mute-other');
}

export interface SoundboardPlaybackArgs {
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  send: (message: NonMirrorMessage) => void;
  enabled: boolean;
  /** Server-side moderation: this client is muted in its room, or the room's soundboard is off. Blocks the LOCAL path too. */
  blocked: boolean;
  /** Custom clips specifically — when false, inbound `source: 'custom'` triggers are dropped; presets are unaffected. */
  customEnabled: boolean;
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
  subscribeRests: (listener: RestListener) => () => void;
}

function conditionsOf(args: SoundboardPlaybackArgs): TriggerConditions {
  return {
    enabled: args.enabled,
    customEnabled: args.customEnabled,
    blocked: args.blocked,
    // Audio only: a muted user's clips still sync.
    mutedUserIds: readSetting('soundboardMutedUsers'),
    peers: readPresence().peers,
    ownHashes: args.activeOwnHashes,
    voices: activeVoices(),
  };
}

/**
 * Wires the trigger gate (lib/soundboardTriggers.ts), which holds every gate and
 * their order, to signaling and the player: it hears peers' presses, plays what
 * the gate admits and sends our own.
 *
 * Every path that actually plays raises a floating note off the sender's avatar,
 * so a clip is attributable rather than anonymous noise. The spawn sits AFTER
 * the gate: a visual for a sound nobody hears is worse than no visual.
 */
export function useSoundboardPlayback(args: SoundboardPlaybackArgs): SoundboardPlayback {
  const { subscribe, send, enabled, selfColor, spawnFloat } = args;
  const [gate] = useState(createTriggerGate);
  // Read at press time, so the subscriptions below never re-subscribe on a setting change.
  const argsRef = useRef(args);
  argsRef.current = args;

  /** The note is the sender's identity colour, matching their tile and sidebar row. */
  const spawnNoteFor = useCallback(
    (fromPeerId: string) => {
      const peer = readPresence().peers.find((p) => p.id === fromPeerId);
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
      if (msg.type !== 'soundboard-trigger') return;
      const { source, clipId, from } = msg;
      // Falls back to the session id for a sender not on the roster yet, which
      // is no worse than keying the sender's bucket on it throughout.
      const fromUserId = readPresence().peers.find((p) => p.id === from)?.userId ?? from;
      if (!gate.inbound(source, clipId, fromUserId, conditionsOf(argsRef.current), Date.now())) return;
      void playClip(clipId, source, readSetting('soundboardVolume')).then((played) => {
        // Sync is a background pull, so a peer can fire a clip before this
        // device holds it. Hold the press for its bytes rather than dropping
        // it — the note has already spawned, so silence here reads as broken.
        if (!played && source === 'custom') gate.hold(clipId, from, fromUserId, Date.now());
      });
      spawnNoteFor(from);
    });
  }, [subscribe, gate, spawnNoteFor]);

  // The one moment a press that found no bytes can still be honoured. The gate
  // re-runs everything the wait could have invalidated: the clip may have been
  // retracted, or its sender silenced, in the seconds it took to land.
  useEffect(() => {
    return window.chickadee?.soundboard.cache.onAdded((hash) => {
      const press = gate.replay(hash, conditionsOf(argsRef.current), Date.now());
      if (!press) return;
      void playClip(hash, 'custom', readSetting('soundboardVolume'));
      spawnNoteFor(press.fromPeerId);
    });
  }, [gate, spawnNoteFor]);

  const triggerClip = useCallback(
    (source: SoundboardClipSource, clipId: string): void => {
      if (!gate.local(source, clipId, conditionsOf(argsRef.current), Date.now())) return;
      void playClip(clipId, source, readSetting('soundboardVolume'));
      // The server never echoes a trigger back to its sender, so this is the
      // only self path — and the only confirmation a hotkey or MIDI pad gets,
      // neither of which has a panel tile to grey out.
      spawnFloat(pickNoteGlyph(Math.random()), 'self', 'note', selfColor);
      send({ type: 'soundboard-trigger', source, clipId });
    },
    [gate, send, selfColor, spawnFloat],
  );

  return { triggerClip, subscribeRests: gate.subscribeRests };
}
