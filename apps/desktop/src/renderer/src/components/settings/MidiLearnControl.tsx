import { CircleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { useMidiLearn } from '../../hooks/useMidiLearn';
import { useSetting } from '../../hooks/useSetting';
import { armMidiLearn, readMidiLearn } from '../../lib/midiLearn';
import { normalizeKeybindMidiNotes } from '../../lib/midiBindings';

interface MidiLearnControlProps {
  /** A `KeybindSettingKey`, `positionId(n)` or `groupId(id)`. */
  bindingId: string;
  /** What this binding is, for the button's title. */
  label: string;
  /** Omitted for action bindings, which this component reads and writes itself. */
  note?: number | null;
  onChangeNote?: (note: number | null) => void;
  disabled?: boolean;
  conflict?: string;
}

/**
 * Learn/Clear for one MIDI binding, and the ONLY place that pair is spelled out
 * because it was hand-copied across five rows in three files before this.
 *
 * An ACTION binding reads and writes `keybindMidiNotes` itself rather than
 * taking the value as a prop, which is what lets a tab render one of these
 * without App threading a pair of props per action; the armed target and the
 * controller's availability come from lib/midiLearn.ts the same way. The soundboard's positions
 * and groups pass theirs through TriggerBinding, since those live in
 * differently-shaped settings.
 */
export function MidiLearnControl({
  bindingId,
  label,
  note,
  onChangeNote,
  disabled = false,
  conflict,
}: MidiLearnControlProps): React.JSX.Element | null {
  const [midiEnabled] = useSetting('midiEnabled');
  const [rawKeybindNotes, applyKeybindNotes] = useSetting('keybindMidiNotes');
  // A slice per control, so arming one re-renders only the one it arms and the one it disarms.
  const learning = useMidiLearn((m) => m.learnTarget === bindingId);
  const available = useMidiLearn((m) => m.available);
  // Armed past its row (Settings closed), the next pad press would rebind with nothing on screen.
  useEffect(() => () => {
    if (readMidiLearn().learnTarget === bindingId) armMidiLearn(null);
  }, [bindingId]);

  const ownsSetting = onChangeNote === undefined;
  const keybindNotes = normalizeKeybindMidiNotes(rawKeybindNotes);
  const value = ownsSetting ? keybindNotes[bindingId] : note;
  const setValue = (next: number | null): void => {
    if (onChangeNote) onChangeNote(next);
    else applyKeybindNotes({ ...keybindNotes, [bindingId]: next });
  };

  if (!midiEnabled) return null;

  // Note 0 is falsy, so both checks are load-bearing.
  const bound = value !== null && value !== undefined;

  return (
    <>
      <button
        type="button"
        className={`seg-btn midi-btn${learning ? ' seg-btn--armed' : ''}`}
        disabled={disabled || !available}
        title={learning ? 'Press a pad on your controller' : `Assign a MIDI note to ${label}`}
        onClick={() => armMidiLearn(learning ? null : bindingId)}
      >
        {learning ? 'Press a pad…' : bound ? `Note ${value}` : 'Learn'}
      </button>
      {bound && (
        <button
          type="button"
          className="seg-btn midi-btn"
          disabled={disabled}
          title={`Clear the MIDI note for ${label}`}
          onClick={() => setValue(null)}
        >
          Clear
        </button>
      )}
      {conflict && !learning && <span className="keybind-row__conflict"><CircleAlert size={12} className="danger-mark" aria-hidden />{conflict}</span>}
    </>
  );
}
