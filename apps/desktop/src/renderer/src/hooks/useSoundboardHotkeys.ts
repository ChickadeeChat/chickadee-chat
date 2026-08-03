import { useEffect, useMemo, useRef } from 'react';
import type { SoundboardLibraryClip } from '@chickadee/shared';
import {
  bindingsSignature,
  isTextEntryTarget,
  resolveKeyBindings,
  resolveMidiBindings,
} from '../lib/soundboardPositions';
import type { SoundboardClipSource } from '../lib/soundboardPlayer';

export interface SoundboardHotkeysArgs {
  /** Index-aligned accelerators, '' unbound (already normalized by the settings store). */
  hotkeys: string[];
  /** Index-aligned MIDI notes, null unbound. Consumed by useMidiTriggers, resolved here so both share one model. */
  midiNotes: (number | null)[];
  /** Whether keys fire while another app is focused. */
  global: boolean;
  enabled: boolean;
  customEnabled: boolean;
  /** The active clips, in display order — position N is `activeOwnClips[N]`. */
  activeOwnClips: SoundboardLibraryClip[];
  triggerClip: (source: SoundboardClipSource, clipId: string) => void;
}

export interface SoundboardHotkeys {
  /** MIDI note -> position, for useMidiTriggers. */
  midiBindings: Map<number, number>;
  /** Fire the clip at `position`, applying the same guards as a key press. Used by the MIDI path. */
  triggerPosition: (position: number) => void;
}

/**
 * Registers the POSITIONAL soundboard key bindings with the main process and
 * plays the clip at the fired position.
 *
 * Deliberately not folded into useKeybindSync: that hook is a flat list of 1:1
 * key-to-action effects, whereas this one owns a resolution model (position ->
 * active clip) and a full-replace reconcile.
 *
 * Registration depends ONLY on the keys and the global flag — never on the
 * library. Adding a clip, activating a category or reordering anything changes
 * which sound a position plays without touching main at all, which is the whole
 * point of binding positions rather than clip identities.
 */
export function useSoundboardHotkeys({
  hotkeys,
  midiNotes,
  global,
  enabled,
  customEnabled,
  activeOwnClips,
  triggerClip,
}: SoundboardHotkeysArgs): SoundboardHotkeys {
  const bindings = useMemo(() => resolveKeyBindings(hotkeys), [hotkeys]);
  const midiBindings = useMemo(() => resolveMidiBindings(midiNotes), [midiNotes]);
  // A value signature, never the array identity — otherwise every settings
  // write re-pushes the whole set and restarts the global hook.
  const signature = bindingsSignature(bindings, global);

  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const clipsRef = useRef(activeOwnClips);
  clipsRef.current = activeOwnClips;
  const triggerRef = useRef(triggerClip);
  triggerRef.current = triggerClip;
  const activeRef = useRef(enabled && customEnabled);
  activeRef.current = enabled && customEnabled;

  const triggerPositionRef = useRef((position: number) => {
    if (!activeRef.current) return;
    const clip = clipsRef.current[position];
    // Fewer active clips than bound positions is normal, not an error: the
    // extra keys are simply inert until the user shares more.
    if (!clip) return;
    triggerRef.current('custom', clip.hash);
  });

  // Push the whole set whenever it changes, and clear it when the feature is
  // off so a disabled soundboard can't leave keys live in main.
  useEffect(() => {
    const active = enabled && customEnabled;
    void window.chickadee?.soundboardKeybinds.set({
      global,
      bindings: active ? bindingsRef.current : [],
    });
    // signature covers the bindings + global flag by value; enabled/customEnabled
    // gate whether they're pushed at all.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled, customEnabled, global]);

  useEffect(() => {
    return window.chickadee?.soundboardKeybinds.onSlot((payload) => {
      // Only reachable on the focused (before-input) path — when the app is
      // unfocused activeElement is the body, so this correctly no-ops and
      // triggering still works while gaming.
      if (isTextEntryTarget(document.activeElement)) return;
      const position = Number(payload);
      if (!Number.isInteger(position)) return;
      triggerPositionRef.current(position);
    });
  }, []);

  return {
    midiBindings,
    triggerPosition: (position: number) => triggerPositionRef.current(position),
  };
}
