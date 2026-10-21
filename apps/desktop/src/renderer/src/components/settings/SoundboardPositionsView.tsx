import { clipTileColor, groupShareState } from '@chickadee/shared';
import { TriggerBinding } from './TriggerBinding';
import { Toggle } from './Toggle';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { useMidiConflicts } from '../../hooks/useMidiConflicts';
import { useSoundboardBindings } from '../../hooks/useSoundboardBindings';
import { useSoundboardLibrary } from '../../hooks/useSoundboardLibrary';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { groupToggleTurnsOn, toggleGroup } from '../../lib/soundboardLibrary';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardPositionsViewProps {
  /** Index-aligned tile colours, or null when colouring by clip, which is what hides the swatches. */
  positionColors: readonly string[] | null;
  onEditPositionColor: (position: number) => void;
  disabled: boolean;
}

/**
 * The sounds manager's Positions view: every trigger position with its binding
 * and the clip it plays now, plus each group's own binding. The one place keys
 * and MIDI notes are edited; the catalog rows only point here.
 */
export function SoundboardPositionsView({
  positionColors,
  onEditPositionColor,
  disabled,
}: SoundboardPositionsViewProps): React.JSX.Element {
  // Index N of `active` is what position N plays right now.
  const { clips, active, groups } = useSoundboardLibrary();
  const bindings = useSoundboardBindings();
  const conflictFor = useKeybindConflicts();
  const midiConflictFor = useMidiConflicts();
  const trigger = { bindings, conflictFor, midiConflictFor, disabled, compact: true };

  function fills(groupId: string): string {
    const at = active.flatMap((c, i) => (c.groupId === groupId ? [i + 1] : []));
    if (at.length === 0) return 'off';
    return at.length === 1 ? `${at[0]}` : `${at[0]}–${at[at.length - 1]}`;
  }

  return (
    <div className="soundboard-positions">
      <p className="hint soundboard-positions__hint">
        {positionColors
          ? 'Keys, MIDI notes and colors belong to positions. Switching a group refills them in list order.'
          : 'Keys and MIDI notes belong to positions. Switching a group refills them in list order.'}
      </p>

      <div className="soundboard-positions__label">Groups</div>
      {groups.length === 0 ? (
        <div className="soundboard-positions__empty">No groups added</div>
      ) : (
        groups.map((group) => {
          const state = groupShareState(clips, group.id);
          return (
            <div key={group.id} className="soundboard-positions__group">
              <span className="soundboard-manager__switch-slot">
                {state !== 'empty' && (
                  <Toggle
                    on={state === 'all'}
                    mixed={state === 'partial'}
                    disabled={disabled}
                    label={`Share ${group.name}`}
                    title={`${groupToggleTurnsOn(state) ? 'Share' : 'Retract'} "${group.name}"`}
                    onClick={() => toggleGroup(group.id)}
                  />
                )}
              </span>
              <span className="soundboard-positions__group-name" title={group.name}>
                {group.name}
              </span>
              <span className="hint soundboard-positions__fills">{fills(group.id)}</span>
              <span className="soundboard-manager__spacer" />
              <TriggerBinding target={{ group }} {...trigger} />
            </div>
          );
        })
      )}

      <div className="soundboard-positions__label">Positions</div>
      <div className="soundboard-positions__grid">
        {Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, position) => {
          const clip = active[position];
          const Icon = clip?.icon ? SOUNDBOARD_ICONS[clip.icon] : null;
          const color = clip ? clipTileColor(clip, position, positionColors) : undefined;
          return (
            <div key={position} className="soundboard-positions__row" data-position={position + 1}>
              <span className="soundboard-positions__num" aria-hidden>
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
              {clip ? (
                <>
                  <span
                    className={`soundboard-manager__tile soundboard-manager__tile--mini${color ? ' soundboard-manager__tile--colored' : ''}`}
                    style={color ? { background: color } : undefined}
                    aria-hidden
                  >
                    {Icon && <Icon size={12} />}
                  </span>
                  <span className="soundboard-positions__clip" title={clip.name}>
                    {clip.name}
                  </span>
                </>
              ) : (
                <span className="soundboard-positions__clip soundboard-positions__clip--empty">Empty</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
