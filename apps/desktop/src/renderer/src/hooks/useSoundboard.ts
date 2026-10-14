import { useCallback, useMemo } from 'react';
import { readSoundboardLibrary, toggleGroup as toggleSoundboardGroup } from '../lib/soundboardLibrary';
import { store } from '../lib/settings';
import { usePresence } from './usePresence';
import { useSelfColor } from './useProfileSync';
import { useSetting } from './useSetting';
import { useSoundboardLibrary } from './useSoundboardLibrary';
import { useSoundboardManifest, type SoundboardManifestArgs } from './useSoundboardManifest';
import { useSoundboardPlayback, type SoundboardPlaybackArgs } from './useSoundboardPlayback';
import { useSoundboardSync, type SoundboardSyncArgs } from './useSoundboardSync';

export interface SoundboardArgs {
  send: SoundboardSyncArgs['send'];
  subscribe: SoundboardSyncArgs['subscribe'];
  setMirror: SoundboardManifestArgs['setMirror'];
  iceServers: SoundboardSyncArgs['iceServers'];
  /** The room's soundboard is off for everyone. */
  roomSoundboardOff: boolean;
  spawnFloat: SoundboardPlaybackArgs['spawnFloat'];
}

/** What the server is silencing this client for, if anything: a moderator's mute, or the room's saved switch. */
export type SoundboardBlock = 'muted' | 'room-off' | null;

export interface Soundboard {
  availability: ReturnType<typeof useSoundboardSync>['availability'];
  triggerClip: ReturnType<typeof useSoundboardPlayback>['triggerClip'];
  stopAll: ReturnType<typeof useSoundboardPlayback>['stopAll'];
  subscribeRests: ReturnType<typeof useSoundboardPlayback>['subscribeRests'];
  block: SoundboardBlock;
  /** Keybind and MIDI entry points; no-ops while custom clips are off. */
  triggerPosition: (position: number) => void;
  toggleGroup: (id: string) => void;
}

/** The soundboard's manifest, playback and clip sync, with the flags and moderation state they read. */
export function useSoundboard({ send, subscribe, setMirror, iceServers, roomSoundboardOff, spawnFloat }: SoundboardArgs): Soundboard {
  const [enabled] = useSetting('soundboardEnabled');
  const [customEnabled] = useSetting('soundboardCustomEnabled');
  const muted = usePresence((s) => s.mutedSoundboards).includes(store.getUserId());
  const selfColor = useSelfColor();

  useSoundboardManifest({ setMirror, enabled, customEnabled });
  const library = useSoundboardLibrary();
  // The only clips this device will serve to a peer, and the only ones a peer
  // may trigger on it beyond what the room advertises: its own, currently
  // marked shared. Memoized so both hooks' ref mirrors are stable.
  const activeOwnHashes = useMemo(() => new Set(library.active.map((c) => c.hash)), [library.active]);
  // Both server-side states, resolved once: the room's soundboard is off for
  // everyone, or a moderator muted this client in it.
  const block: SoundboardBlock = roomSoundboardOff ? 'room-off' : muted ? 'muted' : null;
  const playback = useSoundboardPlayback({
    subscribe,
    send,
    enabled,
    blocked: block !== null,
    roomOff: roomSoundboardOff,
    customEnabled,
    activeOwnHashes,
    selfColor,
    spawnFloat,
  });
  const sync = useSoundboardSync({ send, subscribe, iceServers, enabled, customEnabled, activeOwnHashes });

  const active = enabled && customEnabled;
  const { triggerClip } = playback;
  const triggerPosition = useCallback(
    (position: number) => {
      if (!active) return;
      const clip = readSoundboardLibrary().active[position];
      if (clip) triggerClip('custom', clip.hash);
    },
    [active, triggerClip],
  );
  const toggleGroup = useCallback(
    (id: string) => {
      if (active) toggleSoundboardGroup(id);
    },
    [active],
  );

  return { availability: sync.availability, triggerClip, stopAll: playback.stopAll, subscribeRests: playback.subscribeRests, block, triggerPosition, toggleGroup };
}
