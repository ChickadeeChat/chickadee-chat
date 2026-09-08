import type { SoundboardLibraryClip } from '@chickadee/shared';
import { KeybindRow } from '../KeybindRow';
import { useKeybindConflicts } from '../../hooks/useKeybindConflicts';
import { positionId } from '../../lib/keybindConflicts';
import { SOUNDBOARD_POSITION_COUNT } from '../../lib/soundboardPositions';

interface SoundboardHotkeyProfileProps {
  /** Active clips in display order — index N is what position N plays right now. */
  activeOwnClips: SoundboardLibraryClip[];
  /** Index-aligned accelerators; '' is unbound. Already normalized to SOUNDBOARD_POSITION_COUNT entries. */
  hotkeys: string[];
  onBindPositionKey: (position: number, key: string) => void;
  /** Index-aligned tile colours, or null when colouring by clip — which is what hides the swatches. */
  positionColors: string[] | null;
  onEditPositionColor: (position: number) => void;
  disabled: boolean;
}

/**
 * The sounds manager's right column: every trigger position, its key, and the
 * clip currently sitting in it.
 *
 * This exists because positional bindings are only comprehensible if you can
 * SEE the mapping. A binding names a position, not a clip, so activating or
 * reordering anything re-points every key at once — which is the launchpad
 * behaviour the feature wants, but it used to be readable only by scanning the
 * whole catalog for active clips and reading a key off each row. Showing the
 * positions as their own list turns that into one glance, and it is why the
 * per-clip keybind control in the catalog is gone: the same value now has one
 * obvious home instead of being scattered down the rows it happens to land on.
 *
 * The live clip name per row is the point, not decoration — 25 otherwise
 * identical slots are unreadable without it.
 *
 * MIDI deliberately stays in Settings → Keybindings: a learn button plus a note
 * badge per row is more than this column's width can carry, and the mapping it
 * edits is the same one shown here.
 */
export function SoundboardHotkeyProfile({
  activeOwnClips,
  hotkeys,
  onBindPositionKey,
  positionColors,
  onEditPositionColor,
  disabled,
}: SoundboardHotkeyProfileProps): React.JSX.Element {
  const conflictFor = useKeybindConflicts();
  return (
    <>
      {Array.from({ length: SOUNDBOARD_POSITION_COUNT }, (_, position) => {
        const clip = activeOwnClips[position];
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
            {/* `title` carries the full name, since the column ellipsises. */}
            <span className="soundboard-profile__clip" title={clip?.name}>
              {clip ? clip.name : 'Empty'}
            </span>
          </div>
        );
      })}
    </>
  );
}
