import { useEffect, useMemo, useRef } from 'react';
import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { groupShareState } from '@chickadee/shared';
import {
  bindingsSignature,
  groupBindingsSignature,
  isTextEntryTarget,
  resolveGroupKeyBindings,
  resolveGroupMidiBindings,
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
  /** Group id -> accelerator; '' unbound. */
  groupHotkeys?: Record<string, string>;
  /** Group id -> MIDI note, null unbound. */
  groupMidiNotes?: Record<string, number | null>;
  /** All own clips to determine whether a group is active or inactive. */
  allOwnClips?: SoundboardLibraryClip[];
  groups?: SoundboardGroup[];
  onToggleGroup?: (groupId: string, shared: boolean) => void;
}

export interface SoundboardHotkeys {
  /** MIDI note -> position, for useMidiTriggers. */
  midiBindings: Map<number, number>;
  /** MIDI note -> groupId, for useMidiTriggers. */
  midiGroupBindings: Map<number, string>;
  /** Fire the clip at `position`, applying the same guards as a key press. Used by the MIDI path. */
  triggerPosition: (position: number) => void;
  /** Toggle group between active and inactive. Used by the MIDI path. */
  triggerGroup: (groupId: string) => void;
}

/**
 * Registers the POSITIONAL soundboard key bindings and GROUP hotkeys with the
 * main process, triggering sounds or toggling soundboard groups.
 */
export function useSoundboardHotkeys({
  hotkeys,
  midiNotes,
  global,
  enabled,
  customEnabled,
  activeOwnClips,
  triggerClip,
  groupHotkeys,
  groupMidiNotes,
  allOwnClips,
  groups,
  onToggleGroup,
}: SoundboardHotkeysArgs): SoundboardHotkeys {
  const bindings = useMemo(() => resolveKeyBindings(hotkeys), [hotkeys]);
  const midiBindings = useMemo(() => resolveMidiBindings(midiNotes), [midiNotes]);
  const signature = bindingsSignature(bindings, global);

  const groupBindings = useMemo(
    () => resolveGroupKeyBindings(groupHotkeys ?? {}, groups),
    [groupHotkeys, groups],
  );
  const midiGroupBindings = useMemo(
    () => resolveGroupMidiBindings(groupMidiNotes ?? {}, groups),
    [groupMidiNotes, groups],
  );
  const groupSignature = groupBindingsSignature(groupBindings, global);

  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const clipsRef = useRef(activeOwnClips);
  clipsRef.current = activeOwnClips;
  const triggerRef = useRef(triggerClip);
  triggerRef.current = triggerClip;
  const activeRef = useRef(enabled && customEnabled);
  activeRef.current = enabled && customEnabled;

  const groupBindingsRef = useRef(groupBindings);
  groupBindingsRef.current = groupBindings;
  const allClipsRef = useRef(allOwnClips ?? []);
  allClipsRef.current = allOwnClips ?? [];
  const onToggleGroupRef = useRef(onToggleGroup);
  onToggleGroupRef.current = onToggleGroup;

  const triggerPositionRef = useRef((position: number) => {
    if (!activeRef.current) return;
    const clip = clipsRef.current[position];
    if (!clip) return;
    triggerRef.current('custom', clip.hash);
  });

  const triggerGroupRef = useRef((groupId: string) => {
    if (!activeRef.current) return;
    const clips = allClipsRef.current;
    const turnsOn = groupShareState(clips, groupId) === 'none';
    onToggleGroupRef.current?.(groupId, turnsOn);
  });

  useEffect(() => {
    const active = enabled && customEnabled;
    void window.chickadee?.soundboardKeybinds.set({
      global,
      bindings: active ? bindingsRef.current : [],
    });
  }, [signature, enabled, customEnabled, global]);

  useEffect(() => {
    const active = enabled && customEnabled;
    void window.chickadee?.soundboardKeybinds.setGroups?.({
      global,
      bindings: active ? groupBindingsRef.current : [],
    });
  }, [groupSignature, enabled, customEnabled, global]);

  useEffect(() => {
    return window.chickadee?.soundboardKeybinds.onSlot((payload) => {
      if (isTextEntryTarget(document.activeElement)) return;
      const position = Number(payload);
      if (!Number.isInteger(position)) return;
      triggerPositionRef.current(position);
    });
  }, []);

  useEffect(() => {
    return window.chickadee?.soundboardKeybinds.onGroup?.((groupId) => {
      if (isTextEntryTarget(document.activeElement)) return;
      if (!groupId) return;
      triggerGroupRef.current(groupId);
    });
  }, []);

  return {
    midiBindings,
    midiGroupBindings,
    triggerPosition: (position: number) => triggerPositionRef.current(position),
    triggerGroup: (groupId: string) => triggerGroupRef.current(groupId),
  };
}
