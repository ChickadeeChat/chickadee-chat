import { USER_COLORS } from '../../lib/userColors';

interface SoundboardColorPickerProps {
  /** Shown in the header so it's obvious which row was clicked. */
  clipName: string;
  /** The clip's current custom color (#rrggbb), or null/undefined for none (default). */
  current: string | null;
  /** The local user's profile accent color or blaze default, used for native picker initial value. */
  selfColor: string;
  /** Picking commits immediately; `null` resets to default. The caller closes the picker. */
  onPick: (color: string | null) => void;
  onClose: () => void;
}

/**
 * The per-clip color picker: a nested overlay over the Settings panel.
 *
 * Sibling of the category list in SoundboardManager, matching SoundboardIconPicker's
 * overlay and Escape-scoping mechanics so it cannot collide with drag drop-targets
 * or SettingsModal's window-level Escape listener.
 */
export function SoundboardColorPicker({
  clipName,
  current,
  selfColor,
  onPick,
  onClose,
}: SoundboardColorPickerProps): React.JSX.Element {
  return (
    <div className="backdrop backdrop--scrim backdrop--nested" onClick={onClose}>
      <div
        className="soundboard-color-picker"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onClose();
        }}
      >
        <div className="soundboard-color-picker__title">Color for &ldquo;{clipName}&rdquo;</div>
        <span className="hint">Custom launchpad tile color. Stored locally only.</span>

        <div className="accent-swatches">
          {USER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`accent-swatch${current && current.toLowerCase() === c.toLowerCase() ? ' accent-swatch--active' : ''}`}
              style={{ background: c }}
              onClick={() => onPick(c)}
              aria-label={`Use color ${c}`}
            />
          ))}
          {current && !USER_COLORS.some((c) => c.toLowerCase() === current.toLowerCase()) && (
            <button
              type="button"
              className="accent-swatch accent-swatch--active"
              style={{ background: current }}
              onClick={() => {}}
              aria-label={`Use custom color ${current}`}
            />
          )}
          <label
            className="accent-swatch accent-swatch--custom"
            aria-label="Pick a custom color"
          >
            +
            <input
              type="color"
              value={current || selfColor}
              onChange={(e) => onPick(e.target.value)}
            />
          </label>
        </div>

        <div className="soundboard-color-picker__actions">
          <button
            type="button"
            className="seg-btn"
            disabled={!current}
            onClick={() => onPick(null)}
          >
            Reset to default
          </button>
        </div>
      </div>
    </div>
  );
}
