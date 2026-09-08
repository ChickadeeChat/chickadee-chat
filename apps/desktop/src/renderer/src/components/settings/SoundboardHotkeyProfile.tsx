import type { SoundboardGroup, SoundboardLibraryClip } from '@chickadee/shared';
import { KeybindRow } from '../KeybindRow';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { groupId, positionId } from '../../lib/keybindConflicts';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardHotkeyProfileProps {
  /** Active clips in display order — index N is what position N plays right now. */
  activeOwnClips: SoundboardLibraryClip[];
  /** Index-aligned accelerators; '' is unbound. Already normalized to SOUNDBOARD_POSITION_COUNT entries. */
  hotkeys: string[];
  onBindPositionKey: (position: number, key: string) => void;
  midiNotes: (number | null)[];
  onBindPositionMidiNote: (position: number, note: number | null) => void;
  learnPosition: number | null;
  onLearnPosition: (position: number | null) => void;
  /** Index-aligned tile colours, or null when colouring by clip — which is what hides the swatches. */
  positionColors: string[] | null;
  onEditPositionColor: (position: number) => void;
  groups: SoundboardGroup[];
  groupHotkeys: Record<string, string>;
  onBindGroupKey: (groupId: string, key: string) => void;
  groupMidiNotes: Record<string, number | null>;
  onBindGroupMidiNote: (groupId: string, note: number | null) => void;
  midiEnabled: boolean;
  midiAvailable: boolean;
  learnGroup: string | null;
  onLearnGroup: (groupId: string | null) => void;
  disabled: boolean;
}

/**
 * The sounds manager's right column: two sub-sections showing trigger positions
 * (and their currently active clips) plus soundboard groups with their hotkeys
 * and MIDI bindings for live hot-swapping.
 */
export function SoundboardHotkeyProfile({
  activeOwnClips,
  hotkeys,
  onBindPositionKey,
  midiNotes,
  onBindPositionMidiNote,
  learnPosition,
  onLearnPosition,
  positionColors,
  onEditPositionColor,
  groups,
  groupHotkeys,
  onBindGroupKey,
  groupMidiNotes,
  onBindGroupMidiNote,
  midiEnabled,
  midiAvailable,
  learnGroup,
  onLearnGroup,
  disabled,
}: SoundboardHotkeyProfileProps): React.JSX.Element {
  const conflictFor = useKeybindConflicts(groups);
  return (
    <>
      <div className="soundboard-profile__section-header">Positions</div>
      {Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, position) => {
        const clip = activeOwnClips[position];
        const learning = learnPosition === position;
        const note = midiNotes[position];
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
            {midiEnabled && (
              <button
                type="button"
                className={`seg-btn soundboard-profile__midi-btn${learning ? ' seg-btn--armed-danger' : ''}`}
                disabled={disabled || !midiAvailable}
                title={learning ? 'Press a pad on your controller' : `Assign a MIDI note to position ${position + 1}`}
                onClick={() => onLearnPosition(learning ? null : position)}
              >
                {learning ? 'Pad…' : note !== null && note !== undefined ? `Note ${note}` : 'Learn'}
              </button>
            )}
            {midiEnabled && note !== null && note !== undefined && (
              <button
                type="button"
                className="seg-btn soundboard-profile__midi-clear"
                disabled={disabled}
                title={`Clear the MIDI note for position ${position + 1}`}
                onClick={() => onBindPositionMidiNote(position, null)}
              >
                Clear
              </button>
            )}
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
          const learning = learnGroup === group.id;
          const note = groupMidiNotes[group.id];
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
              {midiEnabled && (
                <button
                  type="button"
                  className={`seg-btn soundboard-profile__midi-btn${learning ? ' seg-btn--armed-danger' : ''}`}
                  disabled={disabled || !midiAvailable}
                  title={learning ? 'Press a pad on your controller' : 'Assign a MIDI note to this group'}
                  onClick={() => onLearnGroup(learning ? null : group.id)}
                >
                  {learning ? 'Pad…' : note !== null && note !== undefined ? `Note ${note}` : 'Learn'}
                </button>
              )}
              {midiEnabled && note !== null && note !== undefined && (
                <button
                  type="button"
                  className="seg-btn soundboard-profile__midi-clear"
                  disabled={disabled}
                  title={`Clear the MIDI note for "${group.name}"`}
                  onClick={() => onBindGroupMidiNote(group.id, null)}
                >
                  Clear
                </button>
              )}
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
