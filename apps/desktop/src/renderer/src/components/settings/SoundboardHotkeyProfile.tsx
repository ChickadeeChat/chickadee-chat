import { TriggerBinding } from './TriggerBinding';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSoundboardBindings } from '../../hooks/useSoundboardBindings';
import { useSoundboardLibrary } from '../../hooks/useSoundboardLibrary';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardHotkeyProfileProps {
  learnTarget: string | null;
  onChangeLearnTarget: (id: string | null) => void;
  /** Index-aligned tile colours, or null when colouring by clip — which is what hides the swatches. */
  positionColors: string[] | null;
  onEditPositionColor: (position: number) => void;
  midiAvailable: boolean;
  disabled: boolean;
}

/**
 * The sounds manager's right column: two sub-sections showing trigger positions
 * (and their currently active clips) plus soundboard groups with their hotkeys
 * and MIDI bindings for live hot-swapping.
 */
export function SoundboardHotkeyProfile({
  learnTarget,
  onChangeLearnTarget,
  positionColors,
  onEditPositionColor,
  midiAvailable,
  disabled,
}: SoundboardHotkeyProfileProps): React.JSX.Element {
  // Index N of `active` is what position N plays right now.
  const { active, groups } = useSoundboardLibrary();
  const bindings = useSoundboardBindings();
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();
  const trigger = { bindings, conflictFor, midiConflictFor, learnTarget, onChangeLearnTarget, midiAvailable, disabled, compact: true };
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
            <TriggerBinding target={{ position }} {...trigger} />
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
        groups.map((group) => (
          <div key={group.id} className="soundboard-profile__row">
            <span className="soundboard-profile__slot" aria-hidden />
            {positionColors && <span className="soundboard-profile__swatch-spacer" aria-hidden />}
            <TriggerBinding target={{ group }} {...trigger} />
            <span className="soundboard-profile__clip" title={group.name}>
              {group.name}
            </span>
          </div>
        ))
      )}
    </>
  );
}
