import { useState } from 'react';
import { SOUNDBOARD_ICON_NAMES, type SoundboardIconName } from '@chickadee/shared';
import { SOUNDBOARD_ICONS } from '../../lib/soundboardIcons';
import { iconMatchesQuery } from '../../lib/soundboardIconSearch';
import { ColorPicker } from '../ColorPicker';
import { IconGridPicker } from '../IconGridPicker';

interface SoundboardAppearancePickerProps {
  /** The finished header line, so a clip and a position can each name themselves. */
  heading: string;
  /** Absent: no icon section (a position's swatch). Picking commits immediately and does not close. */
  icon?: { current: SoundboardIconName | null; onPick: (icon: SoundboardIconName | null) => void };
  /** Absent: no color section. `selfColor` is the native picker's initial value. The caller closes after `onPick`. */
  color?: { current: string | null; selfColor: string; onPick: (color: string | null) => void };
  /** Offered beside the per-position hint when `icon` is set but `color` is not. */
  onShowPositions?: () => void;
  /** Dismiss with nothing to commit. */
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
 * Also NOT built on `components/Modal.tsx`: that registers its own window-level
 * Escape listener, which would fire alongside SettingsModal's and close both.
 * Hand-rolling the shell lets the `keydown` below stop propagation.
 *
 * Every color pick (swatch or wheel) is a draft: a commit persists the manifest (a
 * synchronous write in main) and re-broadcasts it space-wide, so committing per
 * `input` event would fan one wheel drag out to every space member. Holding the
 * draft until close is also independent of which DOM event the OS chooser fires,
 * and lets a swatch click keep the picker open for the icon grid below it.
 * Done, backdrop and Escape all commit the draft rather than cancel; there is
 * deliberately no Cancel, and the swatch row previews the draft. Cancelling the
 * OS dialog drafts back to `current` and commits nothing.
 */
export function SoundboardAppearancePicker({
  heading,
  icon,
  color,
  onShowPositions,
  onClose,
}: SoundboardAppearancePickerProps): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? color?.current ?? null;

  function close(): void {
    if (color && draft && draft !== color.current) color.onPick(draft);
    else onClose();
  }

  return (
    <div className="backdrop backdrop--scrim backdrop--nested" onClick={close}>
      <div
        className="soundboard-appearance-picker"
        onClick={(e) => e.stopPropagation()}
        // Scopes Escape to this picker. SettingsModal has a window-level
        // keydown that closes the whole panel, and React's root listener runs
        // before the event reaches window.
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          close();
        }}
      >
        <div className="soundboard-appearance-picker__title">{heading}</div>

        {color && (
          <>
            <span className="hint">Custom tile color. Peers see it too.</span>
            <ColorPicker
              value={shown}
              onPick={setDraft}
              fallback={color.selfColor}
              label="color"
            />
            <div>
              <button type="button" className="seg-btn" disabled={!shown} onClick={() => color.onPick(null)}>
                Reset to default
              </button>
            </div>
          </>
        )}

        {icon && !color && (
          <div className="soundboard-appearance-picker__positions">
            <span className="hint">Tile colors are set per position.</span>
            {onShowPositions && (
              <button type="button" className="seg-btn" onClick={onShowPositions}>
                Set colors per position
              </button>
            )}
          </div>
        )}

        {icon && (
          <IconGridPicker
            names={SOUNDBOARD_ICON_NAMES}
            value={icon.current}
            onPick={icon.onPick}
            onClear={() => icon.onPick(null)}
            matches={iconMatchesQuery}
            renderIcon={(name) => {
              const Icon = SOUNDBOARD_ICONS[name];
              return <Icon size={20} />;
            }}
            autoFocus
          />
        )}

        <div className="soundboard-appearance-picker__actions">
          <button type="button" className="seg-btn seg-btn--primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
