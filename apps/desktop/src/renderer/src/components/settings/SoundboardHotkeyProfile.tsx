import { KeybindRow } from '../KeybindRow';
import { MidiLearnControl } from './MidiLearnControl';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSoundboardLibrary } from '../../hooks/useSoundboardLibrary';
import { groupId, positionId } from '../../lib/keybindConflicts';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardHotkeyProfileProps {
  /** Index-aligned accelerators; '' is unbound. Already normalized to SOUNDBOARD_POSITION_COUNT entries. */
  hotkeys: string[];
  onBindPositionKey: (position: number, key: string) => void;
  midiNotes: (number | null)[];
  onBindPositionMidiNote: (position: number, note: number | null) => void;
  learnTarget: string | null;
  onChangeLearnTarget: (id: string | null) => void;
  /** Index-aligned tile colours, or null when colouring by clip — which is what hides the swatches. */
  positionColors: string[] | null;
  onEditPositionColor: (position: number) => void;
  groupHotkeys: Record<string, string>;
  onBindGroupKey: (groupId: string, key: string) => void;
  groupMidiNotes: Record<string, number | null>;
  onBindGroupMidiNote: (groupId: string, note: number | null) => void;
  midiAvailable: boolean;
  disabled: boolean;
}

/**
 * The sounds manager's right column: two sub-sections showing trigger positions
 * (and their currently active clips) plus soundboard groups with their hotkeys
 * and MIDI bindings for live hot-swapping.
 */
export function SoundboardHotkeyProfile({
  hotkeys,
  onBindPositionKey,
  midiNotes,
  onBindPositionMidiNote,
  learnTarget,
  onChangeLearnTarget,
  positionColors,
  onEditPositionColor,
  groupHotkeys,
  onBindGroupKey,
  groupMidiNotes,
  onBindGroupMidiNote,
  midiAvailable,
  disabled,
}: SoundboardHotkeyProfileProps): React.JSX.Element {
  // Index N of `active` is what position N plays right now.
  const { active, groups } = useSoundboardLibrary();
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();
  return (
    <>
      <div className="soundboard-profile__section-header">Positions</div>
      {Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, position) => {
        const clip = active[position];
        return (
          <div
            key={position}
            className={`soundboard-profile__row${clip ? '' : ' soundboard-profile__row--empty'}`}
          >
            <span className="soundboard-profile__slot" aria-hidden>
              {position + 1}
            </span>
            {positionColors && (
              <button
                type="button"
                className={`soundboard-manager__color-swatch${positionColors[position] ? '' : ' soundboard-manager__color-swatch--empty'}`}
                style={positionColors[position] ? { background: positionColors[position] } : undefined}
                title={positionColors[position] ? `Color: ${positionColors[position]} (click to change)` : 'Choose a color'}
                aria-label={`Choose a color for position ${position + 1}`}
                disabled={disabled}
                onClick={() => onEditPositionColor(position)}
              >
                {!positionColors[position] && '+'}
              </button>
            )}
            <div className="soundboard-manager__keybind">
              <KeybindRow
                value={hotkeys[position] ?? ''}
                onChange={(key) => onBindPositionKey(position, key)}
                clearLabel={`Position ${position + 1} keybind`}
                disabled={disabled}
                conflict={conflictFor(positionId(position))}
              />
            </div>
            <MidiLearnControl
              bindingId={positionId(position)}
              label={`position ${position + 1}`}
              note={midiNotes[position]}
              onChangeNote={(next) => onBindPositionMidiNote(position, next)}
              learnTarget={learnTarget}
              onChangeLearnTarget={onChangeLearnTarget}
              available={midiAvailable}
              disabled={disabled}
              compact
              conflict={midiConflictFor(positionId(position))}
            />
            {/* `title` carries the full name, since the column ellipsises. */}
            <span className="soundboard-profile__clip" title={clip?.name}>
              {clip ? clip.name : 'Empty'}
            </span>
          </div>
        );
      })}

      <div className="soundboard-profile__section-header">Groups</div>
      {groups.length === 0 ? (
        <div className="soundboard-profile__empty">No groups added</div>
      ) : (
        groups.map((group) => {
          return (
            <div key={group.id} className="soundboard-profile__row">
              <span className="soundboard-profile__slot" aria-hidden />
              {positionColors && <span className="soundboard-profile__swatch-spacer" aria-hidden />}
              <div className="soundboard-manager__keybind">
                <KeybindRow
                  value={groupHotkeys[group.id] ?? ''}
                  onChange={(key) => onBindGroupKey(group.id, key)}
                  clearLabel={`${group.name} keybind`}
                  disabled={disabled}
                  conflict={conflictFor(groupId(group.id))}
                />
              </div>
              <MidiLearnControl
                bindingId={groupId(group.id)}
                label={`"${group.name}"`}
                note={groupMidiNotes[group.id]}
                onChangeNote={(next) => onBindGroupMidiNote(group.id, next)}
                learnTarget={learnTarget}
                onChangeLearnTarget={onChangeLearnTarget}
                available={midiAvailable}
                disabled={disabled}
                compact
                conflict={midiConflictFor(groupId(group.id))}
              />
              <span className="soundboard-profile__clip" title={group.name}>
                {group.name}
              </span>
            </div>
          );
        })
      )}
    </>
  );
}
