import { useRef, useState } from 'react';
import { SOUNDBOARD_ICON_NAMES, type SoundboardIconName } from '@chickadee/shared';
import { useOverlay } from '../../lib/overlays';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { iconMatchesQuery } from '../../lib/soundboardIconSearch';
import { ColorPicker } from '../ColorPicker';
import { IconGridPicker } from '../IconGridPicker';

interface SoundboardAppearancePickerProps {
  /** The finished header line, so a clip and a position can each name themselves. */
  heading: string;
  /** Absent: no icon section (a position's swatch). Picks are drafts, committed on Done. `current` undefined: a group's clips differ. */
  icon?: { current: SoundboardIconName | null | undefined; onPick: (icon: SoundboardIconName | null) => void };
  /** Absent: no color section. Committed on Done. `current` undefined: a group's clips differ. */
  color?: { current: string | null | undefined; onPick: (color: string | null) => void };
  /** Offered beside the per-position hint when `icon` is set but `color` is not. Runs after the drafts commit and `onClose`. */
  onShowPositions?: () => void;
  /** Every close; on Done, after any changed draft commits. */
  onClose: () => void;
}

/**
 * The per-clip (or per-position) appearance picker: a nested overlay over the Settings panel.
 *
 * Deliberately NOT a `ChevronMenu` (it's `position: fixed` while the settings
 * body scrolls, so it would detach from its row) and NOT an inline panel in the
 * row (that would sit inside `[data-soundboard-hash]`, which the drag's
 * `elementFromPoint` hit-test would resolve as a drop target). It is mounted as
 * a sibling of the group list, so no ancestor carries a `data-soundboard-*` attribute.
 *
 * Every icon and color pick and Reset is a draft: a commit persists the manifest (a synchronous
 * write in main) and re-broadcasts it space-wide, so it happens once, on Done (or the
 * jump to Positions). Cancel, backdrop and Escape discard the drafts; the grid and
 * swatch row preview them.
 */
export function SoundboardAppearancePicker({
  heading,
  icon,
  color,
  onShowPositions,
  onClose,
}: SoundboardAppearancePickerProps): React.JSX.Element {
  // undefined: no draft; null: a drafted reset
  const [draft, setDraft] = useState<string | null | undefined>(undefined);
  const [iconDraft, setIconDraft] = useState<SoundboardIconName | null | undefined>(undefined);
  const shown = draft === undefined ? (color?.current ?? null) : draft;

  function done(): void {
    if (icon && iconDraft !== undefined && iconDraft !== icon.current) icon.onPick(iconDraft);
    if (color && draft !== undefined && draft !== color.current) color.onPick(draft);
    onClose();
  }
  const root = useRef<HTMLDivElement>(null);
  useOverlay({ onClose, root });

  return (
    <div className="backdrop backdrop--scrim backdrop--nested" onClick={onClose}>
      <div
        ref={root}
        className="soundboard-appearance-picker dialog-surface"
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dialog-title">{heading}</div>

        {color && (
          <>
            <span className="hint">Custom tile color. Peers see it too.</span>
            <ColorPicker value={shown} onPick={setDraft} onReset={() => setDraft(null)} label="color" />
          </>
        )}

        {icon && !color && (
          <div className="soundboard-appearance-picker__positions">
            <span className="hint">Tile colors are set per position.</span>
            {onShowPositions && (
              <button
                type="button"
                className="seg-btn"
                onClick={() => {
                  done();
                  onShowPositions();
                }}
              >
                Set colors per position
              </button>
            )}
          </div>
        )}

        {icon && (
          <IconGridPicker
            names={SOUNDBOARD_ICON_NAMES}
            value={iconDraft === undefined ? icon.current : iconDraft}
            onPick={setIconDraft}
            onClear={() => setIconDraft(null)}
            matches={iconMatchesQuery}
            renderIcon={(name) => {
              const Icon = SOUNDBOARD_ICONS[name];
              return <Icon size={20} />;
            }}
            autoFocus
          />
        )}

        <div className="soundboard-appearance-picker__actions">
          <button type="button" className="seg-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="seg-btn seg-btn--primary" onClick={done}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
