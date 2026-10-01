import { useEffect, useMemo, useRef } from 'react';
import { parseBindingId } from '../lib/keybindConflicts';
import { parseMidiMessage } from '../lib/midi';
import { gateKeybindNotes, normalizeKeybindMidiNotes, resolveNoteBindings } from '../lib/midiBindings';
import { armMidiLearn, readMidiLearn, setMidiStatus } from '../lib/midiLearn';
import { readSetting, writeSetting } from '../lib/settings';
import { setGroupNote, setNoteAt, useSoundboardBindings } from './useSoundboardBindings';
import { useSetting } from './useSetting';
import { useSoundboardLibrary } from './useSoundboardLibrary';

export interface MidiTriggersArgs {
  onPress: (id: string) => void;
  onRelease: (id: string) => void;
}

/** Binds a learned note to the armed binding, whichever family it belongs to, and disarms. */
function bindLearnedNote(id: string, note: number): void {
  armMidiLearn(null);
  const target = parseBindingId(id);
  if (!target) return;
  if (target.kind === 'position') setNoteAt(target.position, note);
  else if (target.kind === 'group') setGroupNote(target.id, note);
  else writeSetting('keybindMidiNotes', { ...normalizeKeybindMidiNotes(readSetting('keybindMidiNotes')), [target.key]: note });
}

/**
 * MIDI is not keyboard input, so it needs no focus handling and no typing guard,
 * works while a game is focused, and cannot collide with anything the OS has
 * bound.
 *
 * ONE note -> id map covers every binding family. This used to take a set of
 * props per family — positions, groups, the soundboard panel — which meant each
 * new kind of binding cost four more props, four more refs and another arm in an
 * ordered `if` chain. Resolving to an id means a new binding kind costs nothing
 * in the message handler at all.
 *
 * Requires 'midiSysex' in main's GRANTED_PERMISSIONS — Chromium asks for that
 * string even at { sysex: false }. The handler is deny-by-default, so without it
 * requestMIDIAccess rejects and the feature silently never works.
 */
export function useMidiTriggers({ onPress, onRelease }: MidiTriggersArgs): void {
  const [enabled] = useSetting('midiEnabled');
  const [rawKeybindNotes] = useSetting('keybindMidiNotes');
  const [chatEnabled] = useSetting('chatEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const { midiNotes, groupMidiNotes } = useSoundboardBindings();
  const { groups } = useSoundboardLibrary();

  // Notes are gated exactly as useKeybinds blanks the accelerators, so a
  // switched-off feature can't be driven from a pad either. The soundboard's
  // notes must DROP OUT of the map rather than merely no-op, or an inert
  // position would still shadow an action bound to the same note.
  const soundboardActive = soundboardEnabled && soundboardCustomEnabled;
  const bindings = useMemo(
    () =>
      resolveNoteBindings({
        keybindNotes: gateKeybindNotes(normalizeKeybindMidiNotes(rawKeybindNotes), { chatEnabled, soundboardEnabled }),
        positionNotes: soundboardActive ? midiNotes : [],
        groupNotes: soundboardActive ? groupMidiNotes : {},
        groups,
      }),
    [rawKeybindNotes, chatEnabled, soundboardEnabled, soundboardActive, midiNotes, groupMidiNotes, groups],
  );

  // Armed on a group that has since been deleted, the learn would swallow the
  // next pad press into a binding for a group no longer there.
  useEffect(() => {
    const armed = readMidiLearn().learnTarget;
    const target = armed ? parseBindingId(armed) : null;
    if (target?.kind === 'group' && !groups.some((g) => g.id === target.id)) armMidiLearn(null);
  }, [groups]);

  // Live refs so the message handler never needs re-attaching when a binding
  // changes — re-attaching on every keystroke in Settings would drop pad
  // presses mid-edit. The learn target is read from its store as each message lands.
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const releaseRef = useRef(onRelease);
  releaseRef.current = onRelease;

  useEffect(() => {
    if (!enabled) {
      setMidiStatus(false, 0);
      return;
    }
    const requestAccess = navigator.requestMIDIAccess?.bind(navigator);
    if (!requestAccess) {
      setMidiStatus(false, 0);
      return;
    }

    let cancelled = false;
    let access: MIDIAccess | null = null;

    const handleMessage = (event: MIDIMessageEvent): void => {
      const parsed = parseMidiMessage(event.data);
      if (!parsed) return;
      const learning = readMidiLearn().learnTarget;
      if (learning !== null) {
        // Capture on the DOWN edge only, so lifting off the pad that just bound
        // a note cannot immediately rebind whatever is armed next.
        if (parsed.type === 'press') bindLearnedNote(learning, parsed.note);
        return;
      }
      const id = bindingsRef.current.get(parsed.note);
      if (id === undefined) return;
      if (parsed.type === 'press') pressRef.current(id);
      else releaseRef.current(id);
    };

    /** Re-attach to every input; called again on statechange so hot-plug works. */
    const attach = (): void => {
      if (!access || cancelled) return;
      let count = 0;
      access.inputs.forEach((input) => {
        input.onmidimessage = handleMessage;
        count += 1;
      });
      setMidiStatus(true, count);
    };

    void requestAccess({ sysex: false })
      .then((granted) => {
        if (cancelled) return;
        access = granted;
        granted.onstatechange = attach;
        attach();
      })
      .catch(() => {
        if (!cancelled) setMidiStatus(false, 0);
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
}
