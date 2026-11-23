import { useCallback, useEffect, useRef, useState } from 'react';
import type { NonMirrorMessage, ServerMessage, SoundboardIconName } from '@chickadee/shared';
import { createTriggerGate, type RestListener, type TriggerConditions } from '../lib/soundboardTriggers';
import { activeVoices, clearDecodedCache, playClip, stopClips, stopCount, type SoundboardClipSource } from '../lib/soundboardPlayer';
import { clipRef } from '../lib/soundboardRefs';
import { noteRecentClip } from '../lib/soundboardRecents';
import { STOP_COLOR, STOP_GLYPH, clipIcon, pickNoteGlyph } from '../lib/floatReactions';
import { resolveAccentColor } from '../lib/userColors';
import { readPresence } from '../lib/presence';
import { onSettingChange, readSetting } from '../lib/settings';
import { readCurrentRoom, subscribeCurrentRoom } from '../lib/currentRoom';
import { spawn } from '../lib/floatParticles';
import { PRESET_BY_ID } from '../lib/soundboardAssets';
import { readSoundboardLibrary } from '../lib/soundboardLibrary';

export interface SoundboardPlaybackArgs {
  subscribe: (listener: (message: ServerMessage) => void) => () => void;
  send: (message: NonMirrorMessage) => void;
  enabled: boolean;
  /** Server-side moderation: this client is muted in its room, or the room's soundboard is off. Blocks the LOCAL path too. */
  blocked: boolean;
  /** The room's soundboard is off: the one block Stop obeys, matching the server, which drops a stop there. */
  roomOff: boolean;
  /** Custom clips specifically: when false, inbound `source: 'custom'` triggers are dropped; presets are unaffected. */
  customEnabled: boolean;
  /**
   * This device's own active clips. The room roster excludes self, so without
   * these a peer triggering one of THIS user's clips would be dropped here.
   * Same set that gates serving in useSoundboardSync.
   */
  activeOwnHashes: ReadonlySet<string>;
  /** Local user's effective accent color, for the note our own triggers raise. */
  selfColor: string;
}

export interface SoundboardPlayback {
  /** Plays a clip locally immediately (optimistic, no network wait) and broadcasts the trigger. */
  triggerClip: (source: SoundboardClipSource, clipId: string) => void;
  /** Silences every clip playing in the room, for everyone, then tells the room. */
  stopAll: () => void;
  /**
   * Every rest the gates START, as `(key, untilMs)`: `BOARD_REST` for the
   * bucket, `STOP_REST` for our Stop, a `clipRef` for the repeat gate.
   *
   * PUSHED rather than returned from `triggerClip`, because the caller is not
   * the only thing that consumes a gate: a hotkey, a MIDI pad and an INBOUND
   * peer trigger all spend the same buckets, and the repeat map is deliberately
   * shared with peers. A panel inferring rests from its own clicks therefore
   * showed tiles as ready that the gate would refuse: worst in exactly the busy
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

/** Sender first, then our own library (a peer can fire our clip), then anyone; `soundboardShowPeerIcons` hides peers' as the panel does. */
function pressIcon(source: SoundboardClipSource, clipId: string, fromPeerId: string): SoundboardIconName | undefined {
  if (source === 'preset') return PRESET_BY_ID.get(clipId)?.icon;
  const own = readSoundboardLibrary().active;
  if (!readSetting('soundboardShowPeerIcons')) return clipIcon(clipId, [own]);
  const { peers } = readPresence();
  const sender = peers.find((p) => p.id === fromPeerId)?.soundboardClips;
  return clipIcon(clipId, [sender, own, ...peers.map((p) => p.soundboardClips)]);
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
  const { subscribe, send, enabled, customEnabled, roomOff, selfColor } = args;
  const [gate] = useState(createTriggerGate);
  /** The userId behind each clipRef's latest peer press, so muting that peer can silence it. */
  const [pressedBy] = useState(() => new Map<string, string>());
  // Read at press time, so the subscriptions below never re-subscribe on a setting change.
  const argsRef = useRef(args);
  argsRef.current = args;

  /** The note is the sender's identity colour, matching their tile and sidebar row. */
  const spawnNoteFor = useCallback((fromPeerId: string, source: SoundboardClipSource, clipId: string) => {
    const peer = readPresence().peers.find((p) => p.id === fromPeerId);
    spawn(
      pickNoteGlyph(Math.random()),
      fromPeerId,
      'note',
      peer ? resolveAccentColor(peer.accentColor, peer.userId) : undefined,
      pressIcon(source, clipId, fromPeerId),
    );
  }, []);

  // Decoded clips are the soundboard's largest runtime cost, and the cache is
  // module-level: without this it holds megabytes for a feature the user has
  // switched off, until the app closes.
  useEffect(() => {
    if (!enabled) {
      clearDecodedCache();
      stopClips();
    }
  }, [enabled]);

  // Off, muted or gone means silent now, not once the clip ends: up to 10 s of a sound the user just turned away.
  useEffect(() => {
    if (!customEnabled) stopClips((ref) => ref.startsWith(clipRef('custom', '')));
  }, [customEnabled]);

  useEffect(
    () => onSettingChange('soundboardMutedUsers', (muted) => stopClips((ref) => muted.includes(pressedBy.get(ref) ?? ''))),
    [pressedBy],
  );

  // A moderator switching the room's soundboard off silences it for the room, which the server enforces only for new presses.
  useEffect(() => {
    if (!roomOff) return;
    stopClips();
    gate.dropHeld();
  }, [roomOff, gate]);

  // A clip belongs to the room it was pressed in, and so does a press still waiting for its bytes.
  useEffect(() => {
    let room = readCurrentRoom();
    return subscribeCurrentRoom(() => {
      if (readCurrentRoom() === room) return;
      room = readCurrentRoom();
      stopClips();
      gate.dropHeld();
    });
  }, [gate]);

  // "Clear synced sounds" deletes peer clips from disk; a retained buffer would
  // otherwise keep a cleared clip playable. Deliberately drops own and preset
  // buffers too: strictly safer than being selective, and they re-decode on
  // demand. useSoundboardSync subscribes to this same channel independently for
  // its own hash sets; two listeners on one channel is fine.
  useEffect(() => {
    return window.chickadee?.soundboard.storage.onCleared(() => clearDecodedCache());
  }, []);

  useEffect(() => {
    return subscribe((msg) => {
      if (msg.type === 'soundboard-stop') {
        if (!argsRef.current.enabled) return;
        stopClips();
        gate.dropHeld();
        spawn(STOP_GLYPH, msg.from, 'stop', STOP_COLOR);
        return;
      }
      if (msg.type !== 'soundboard-trigger') return;
      const { source, clipId, from } = msg;
      // Falls back to the session id for a sender not on the roster yet, which
      // is no worse than keying the sender's bucket on it throughout.
      const fromUserId = readPresence().peers.find((p) => p.id === from)?.userId ?? from;
      if (!gate.inbound(source, clipId, fromUserId, conditionsOf(argsRef.current), Date.now())) return;
      pressedBy.set(clipRef(source, clipId), fromUserId);
      const stops = stopCount();
      void playClip(clipId, source).then((played) => {
        // Sync is a background pull, so a peer can fire a clip before this
        // device holds it. Hold the press for its bytes rather than dropping
        // it: the note has already spawned, so silence here reads as broken.
        // Unless a stop landed meanwhile: it silenced this press too.
        if (!played && source === 'custom' && stopCount() === stops) gate.hold(clipId, from, fromUserId, Date.now());
      });
      spawnNoteFor(from, source, clipId);
    });
  }, [subscribe, gate, spawnNoteFor]);

  // The one moment a press that found no bytes can still be honoured. The gate
  // re-runs everything the wait could have invalidated: the clip may have been
  // retracted, or its sender silenced, in the seconds it took to land.
  useEffect(() => {
    return window.chickadee?.soundboard.cache.onAdded((hash) => {
      const press = gate.replay(hash, conditionsOf(argsRef.current), Date.now());
      if (!press) return;
      pressedBy.set(clipRef('custom', hash), press.fromUserId);
      void playClip(hash, 'custom');
      spawnNoteFor(press.fromPeerId, 'custom', hash);
    });
  }, [gate, spawnNoteFor]);

  const triggerClip = useCallback(
    (source: SoundboardClipSource, clipId: string): void => {
      if (!gate.local(source, clipId, conditionsOf(argsRef.current), Date.now())) return;
      pressedBy.delete(clipRef(source, clipId));
      void playClip(clipId, source);
      noteRecentClip(clipRef(source, clipId));
      // The server never echoes a trigger back to its sender, so this is the
      // only self path, and the only confirmation a hotkey or MIDI pad gets,
      // neither of which has a panel tile to grey out.
      spawn(pickNoteGlyph(Math.random()), 'self', 'note', selfColor, pressIcon(source, clipId, 'self'));
      send({ type: 'soundboard-trigger', source, clipId });
    },
    [gate, send, selfColor],
  );

  const stopAll = useCallback((): void => {
    const { enabled, roomOff } = argsRef.current;
    if (!enabled || roomOff || !gate.stop(Date.now())) return;
    stopClips();
    // As with a trigger, the server never echoes a stop, so this is our only ■.
    spawn(STOP_GLYPH, 'self', 'stop', STOP_COLOR);
    send({ type: 'soundboard-stop' });
  }, [gate, send]);

  return { triggerClip, stopAll, subscribeRests: gate.subscribeRests };
}
