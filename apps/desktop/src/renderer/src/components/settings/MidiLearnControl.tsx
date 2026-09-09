import { useSetting } from '../../hooks/useSetting';
import { normalizeKeybindMidiNotes } from '../../lib/midiBindings';

interface MidiLearnControlProps {
  /** A `KeybindSettingKey`, `positionId(n)` or `groupId(id)`. */
  bindingId: string;
  /** What this binding is, for the button's title. */
  label: string;
  /** Omitted for action bindings, which this component reads and writes itself. */
  note?: number | null;
  onChangeNote?: (note: number | null) => void;
  learnTarget: string | null;
  onChangeLearnTarget: (id: string | null) => void;
  available: boolean;
  disabled?: boolean;
  /** Tighter sizing for the sounds manager's narrow hotkey column. */
  compact?: boolean;
  conflict?: string;
}

/**
 * Learn/Clear for one MIDI binding, and the ONLY place that pair is spelled out
 * — it was hand-copied across five rows in three files before this.
 *
 * An ACTION binding reads and writes `keybindMidiNotes` itself rather than
 * taking the value as a prop, which is what lets a tab render one of these
 * without App threading a pair of props per action. The soundboard's positions
 * and groups keep passing theirs, since those live in differently-shaped
 * settings their own editors already own.
 */
export function MidiLearnControl({
  bindingId,
  label,
  note,
  onChangeNote,
  learnTarget,
  onChangeLearnTarget,
  available,
  disabled = false,
  compact = false,
  conflict,
}: MidiLearnControlProps): React.JSX.Element | null {
  const [midiEnabled] = useSetting('midiEnabled');
  const [rawKeybindNotes, applyKeybindNotes] = useSetting('keybindMidiNotes');

  const ownsSetting = onChangeNote === undefined;
  const keybindNotes = normalizeKeybindMidiNotes(rawKeybindNotes);
  const value = ownsSetting ? keybindNotes[bindingId] : note;
  const setValue = (next: number | null): void => {
    if (onChangeNote) onChangeNote(next);
    else applyKeybindNotes({ ...keybindNotes, [bindingId]: next });
  };

  if (!midiEnabled) return null;

  const learning = learnTarget === bindingId;
  // Note 0 is falsy, so both checks are load-bearing.
  const bound = value !== null && value !== undefined;

  return (
    <>
      <button
        type="button"
        className={`seg-btn${learning ? ' seg-btn--armed' : ''}${compact ? ' soundboard-profile__midi-btn' : ''}`}
        disabled={disabled || !available}
        title={learning ? 'Press a pad on your controller' : `Assign a MIDI note to ${label}`}
        onClick={() => onChangeLearnTarget(learning ? null : bindingId)}
      >
        {learning ? 'Press a pad…' : bound ? `Note ${value}` : 'Learn'}
      </button>
      {bound && (
        <button
          type="button"
          className={`seg-btn${compact ? ' soundboard-profile__midi-clear' : ''}`}
          disabled={disabled}
          title={`Clear the MIDI note for ${label}`}
          onClick={() => setValue(null)}
        >
          Clear
        </button>
      )}
      {conflict && !learning && <span className="keybind-row__conflict">{conflict}</span>}
    </>
  );
}
