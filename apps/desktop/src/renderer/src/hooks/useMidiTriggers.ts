import { useEffect, useRef, useState } from 'react';
import { parseMidiMessage } from '../lib/midi';

export interface MidiTriggersArgs {
  enabled: boolean;
  /** MIDI note -> trigger position, from useSoundboardHotkeys. */
  midiBindings: Map<number, number>;
  triggerPosition: (position: number) => void;
  /** When set, the next pad press is captured for this position instead of triggering it. */
  learnPosition?: number | null;
  onLearned?: (position: number, note: number) => void;
  /** MIDI note -> groupId, from useSoundboardHotkeys. */
  midiGroupBindings?: Map<number, string>;
  triggerGroup?: (groupId: string) => void;
  /** When set, the next pad press is captured for this group instead of triggering it. */
  learnGroup?: string | null;
  onLearnedGroup?: (groupId: string, note: number) => void;
  /** MIDI note to toggle the soundboard panel open/closed. */
  panelMidiNote?: number | null;
  triggerPanel?: () => void;
  /** When true, the next pad press is captured for the soundboard panel toggle. */
  learnPanel?: boolean;
  onLearnedPanel?: (note: number) => void;
}

export interface MidiStatus {
  /** False when the runtime has no Web MIDI at all, or access was refused. */
  available: boolean;
  /** Connected input devices; 0 with `available` true means "works, nothing plugged in". */
  deviceCount: number;
}

/**
 * MIDI is not keyboard input, so it needs no focus handling and no typing guard,
 * works while a game is focused, and cannot collide with anything the OS has
 * bound. Because POSITIONS are bound, a pad map survives activating and
 * deactivating clips.
 *
 * Requires 'midiSysex' in main's GRANTED_PERMISSIONS — Chromium asks for that
 * string even at { sysex: false }. The handler is deny-by-default, so without it
 * requestMIDIAccess rejects and the feature silently never works.
 */
export function useMidiTriggers({
  enabled,
  midiBindings,
  triggerPosition,
  learnPosition = null,
  onLearned,
  midiGroupBindings,
  triggerGroup,
  learnGroup = null,
  onLearnedGroup,
  panelMidiNote = null,
  triggerPanel,
  learnPanel = false,
  onLearnedPanel,
}: MidiTriggersArgs): MidiStatus {
  const [status, setStatus] = useState<MidiStatus>({ available: false, deviceCount: 0 });

  // Live refs so the message handler never needs re-attaching when a binding
  // or the learn target changes — re-attaching on every keystroke in Settings
  // would drop pad presses mid-edit.
  const bindingsRef = useRef(midiBindings);
  bindingsRef.current = midiBindings;
  const triggerRef = useRef(triggerPosition);
  triggerRef.current = triggerPosition;
  const learnRef = useRef(learnPosition);
  learnRef.current = learnPosition;
  const onLearnedRef = useRef(onLearned);
  onLearnedRef.current = onLearned;

  const groupBindingsRef = useRef(midiGroupBindings);
  groupBindingsRef.current = midiGroupBindings;
  const triggerGroupRef = useRef(triggerGroup);
  triggerGroupRef.current = triggerGroup;
  const learnGroupRef = useRef(learnGroup);
  learnGroupRef.current = learnGroup;
  const onLearnedGroupRef = useRef(onLearnedGroup);
  onLearnedGroupRef.current = onLearnedGroup;

  const panelMidiNoteRef = useRef(panelMidiNote);
  panelMidiNoteRef.current = panelMidiNote;
  const triggerPanelRef = useRef(triggerPanel);
  triggerPanelRef.current = triggerPanel;
  const learnPanelRef = useRef(learnPanel);
  learnPanelRef.current = learnPanel;
  const onLearnedPanelRef = useRef(onLearnedPanel);
  onLearnedPanelRef.current = onLearnedPanel;

  useEffect(() => {
    if (!enabled) {
      setStatus({ available: false, deviceCount: 0 });
      return;
    }
    const requestAccess = navigator.requestMIDIAccess?.bind(navigator);
    if (!requestAccess) {
      setStatus({ available: false, deviceCount: 0 });
      return;
    }

    let cancelled = false;
    let access: MIDIAccess | null = null;

    const handleMessage = (event: MIDIMessageEvent): void => {
      const parsed = parseMidiMessage(event.data);
      if (!parsed) return;
      const learningGrp = learnGroupRef.current;
      if (learningGrp) {
        onLearnedGroupRef.current?.(learningGrp, parsed.note);
        return;
      }
      const learningPos = learnRef.current;
      if (learningPos !== null && learningPos !== undefined) {
        onLearnedRef.current?.(learningPos, parsed.note);
        return;
      }
      if (learnPanelRef.current) {
        onLearnedPanelRef.current?.(parsed.note);
        return;
      }
      if (
        panelMidiNoteRef.current !== null &&
        panelMidiNoteRef.current !== undefined &&
        parsed.note === panelMidiNoteRef.current
      ) {
        triggerPanelRef.current?.();
        return;
      }
      const grpId = groupBindingsRef.current?.get(parsed.note);
      if (grpId !== undefined) {
        triggerGroupRef.current?.(grpId);
        return;
      }
      const position = bindingsRef.current.get(parsed.note);
      if (position !== undefined) triggerRef.current(position);
    };

    /** Re-attach to every input; called again on statechange so hot-plug works. */
    const attach = (): void => {
      if (!access || cancelled) return;
      let count = 0;
      access.inputs.forEach((input) => {
        input.onmidimessage = handleMessage;
        count += 1;
      });
      setStatus({ available: true, deviceCount: count });
    };

    void requestAccess({ sysex: false })
      .then((granted) => {
        if (cancelled) return;
        access = granted;
        granted.onstatechange = attach;
        attach();
      })
      .catch(() => {
        if (!cancelled) setStatus({ available: false, deviceCount: 0 });
      });

    return () => {
      cancelled = true;
      if (access) {
        access.onstatechange = null;
        access.inputs.forEach((input) => {
          input.onmidimessage = null;
        });
      }
    };
  }, [enabled]);

  return status;
}
