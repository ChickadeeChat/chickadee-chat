import { useEffect, useMemo, useRef } from 'react';
import { parseBindingId } from '../lib/keybindConflicts';
import { parseMidiMessage } from '../lib/midi';
import { normalizeKeybindMidiNotes, resolveNoteBindings } from '../lib/midiBindings';
import { armMidiLearn, readMidiLearn, setMidiLastPress, setMidiStatus } from '../lib/midiLearn';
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
 * props per family (positions, groups, the soundboard panel) which meant each
 * new kind of binding cost four more props, four more refs and another arm in an
 * ordered `if` chain. Resolving to an id means a new binding kind costs nothing
 * in the message handler at all.
 *
 * Requires 'midiSysex' in main's GRANTED_PERMISSIONS: Chromium asks for that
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

  const bindings = useMemo(
    () =>
      resolveNoteBindings({
        keybindNotes: normalizeKeybindMidiNotes(rawKeybindNotes),
        positionNotes: midiNotes,
        groupNotes: groupMidiNotes,
        groups,
        chatEnabled,
        soundboardEnabled,
        soundboardCustomEnabled,
      }),
    [rawKeybindNotes, chatEnabled, soundboardEnabled, soundboardCustomEnabled, midiNotes, groupMidiNotes, groups],
  );

  // Armed on a group that has since been deleted, the learn would swallow the
  // next pad press into a binding for a group no longer there.
  useEffect(() => {
    const armed = readMidiLearn().learnTarget;
    const target = armed ? parseBindingId(armed) : null;
    if (target?.kind === 'group' && !groups.some((g) => g.id === target.id)) armMidiLearn(null);
  }, [groups]);

  // Live refs so the message handler never needs re-attaching when a binding
  // changes: re-attaching on every keystroke in Settings would drop pad
  // presses mid-edit. The learn target is read from its store as each message lands.
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const releaseRef = useRef(onRelease);
  releaseRef.current = onRelease;

  useEffect(() => {
    if (!enabled) {
      setMidiStatus(false);
      return;
    }
    const requestAccess = navigator.requestMIDIAccess?.bind(navigator);
    if (!requestAccess) {
      setMidiStatus(false);
      return;
    }

    let cancelled = false;
    let access: MIDIAccess | null = null;
    let loggedInputs: string | null = null;
    // input id -> note -> the id it pressed, so an unplugged pad still releases its hold.
    const held = new Map<string, Map<number, string>>();
    const releaseHeld = (inputId: string): void => {
      const notes = held.get(inputId);
      held.delete(inputId);
      notes?.forEach((id) => releaseRef.current(id));
    };

    const handleMessage = (inputId: string, event: MIDIMessageEvent): void => {
      const parsed = parseMidiMessage(event.data);
      if (!parsed) return;
      if (parsed.type === 'control') {
        setMidiLastPress('control', parsed.controller);
        return;
      }
      const notes = held.get(inputId);
      if (parsed.type === 'release') {
        const heldId = notes?.get(parsed.note);
        // No press recorded here (a learned pad's lift, a pad held before attach): a stray release would end a hold-mode Mute.
        if (heldId === undefined) return;
        notes?.delete(parsed.note);
        releaseRef.current(heldId);
        return;
      }
      setMidiLastPress('note', parsed.note);
      // Capture on the DOWN edge only, so lifting off the pad that just bound
      // a note cannot immediately rebind whatever is armed next.
      const learning = readMidiLearn().learnTarget;
      if (learning !== null) {
        bindLearnedNote(learning, parsed.note);
        return;
      }
      const id = notes?.get(parsed.note) ?? bindingsRef.current.get(parsed.note);
      if (id === undefined) return;
      if (notes) notes.set(parsed.note, id);
      else held.set(inputId, new Map([[parsed.note, id]]));
      pressRef.current(id);
    };

    /** Re-attach to every input; called again on statechange so hot-plug works. */
    const attach = (): void => {
      if (!access || cancelled) return;
      const live = new Set<string>();
      const list: string[] = [];
      access.inputs.forEach((input, inputId) => {
        // Chromium can keep an unplugged port in the map, marked disconnected.
        if (input.state === 'disconnected') return;
        input.onmidimessage = (event) => handleMessage(inputId, event);
        live.add(inputId);
        list.push(input.name ?? 'unnamed');
      });
      for (const inputId of [...held.keys()]) if (!live.has(inputId)) releaseHeld(inputId);
      const names = list.join(', ');
      if (names !== loggedInputs) {
        loggedInputs = names;
        setMidiStatus(true, list);
        console.info(`[midi] ${live.size} input${live.size === 1 ? '' : 's'}${names ? `: ${names}` : ''}`);
      }
    };

    void requestAccess({ sysex: false })
      .then((granted) => {
        if (cancelled) return;
        access = granted;
        granted.onstatechange = attach;
        attach();
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn(`[midi] access refused: ${err instanceof Error ? err.name : 'unknown'}`);
        setMidiStatus(false);
      });

    return () => {
      cancelled = true;
      for (const inputId of [...held.keys()]) releaseHeld(inputId);
      if (access) {
        access.onstatechange = null;
        access.inputs.forEach((input) => {
          input.onmidimessage = null;
        });
      }
    };
  }, [enabled]);
}
