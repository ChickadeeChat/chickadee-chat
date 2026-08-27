import { useState } from 'react';
import { USER_COLORS } from '../../lib/userColors';

interface SoundboardColorPickerProps {
  /** Shown in the header so it's obvious which row was clicked. */
  clipName: string;
  /** The clip's current custom color (#rrggbb), or null/undefined for none (default). */
  current: string | null;
  /** The local user's profile accent color or blaze default, used for native picker initial value. */
  selfColor: string;
  /** Commits the color; `null` resets to default. The caller closes the picker. */
  onPick: (color: string | null) => void;
  /** Dismiss with nothing to commit. */
  onClose: () => void;
}

/**
 * The per-clip color picker: a nested overlay over the Settings panel.
 *
 * Sibling of the category list in SoundboardManager, matching SoundboardIconPicker's
 * overlay and Escape-scoping mechanics so it cannot collide with drag drop-targets
 * or SettingsModal's window-level Escape listener.
 *
 * A swatch commits on click, but the native picker only DRAFTS: Chromium fires
 * `input` continuously while the OS color wheel is dragged, and since a commit
 * persists the manifest (a synchronous write in main) and re-broadcasts it
 * space-wide, committing per event would fan one drag out to every space member.
 * Drafting locally and committing once on close is deliberately independent of
 * which DOM event the OS chooser fires and when — `change` is not a dependable
 * "done" signal for a color input. It also fixes the drag being unusable: a
 * commit closes this overlay, so the first twitch of the wheel used to win.
 *
 * Done is the explicit commit; dismissing (backdrop or Escape) does exactly the
 * same thing rather than cancelling. There is deliberately no Cancel — every
 * other control here is instant, and the swatch row previews the draft, so what
 * you see is what lands. Cancelling the OS dialog reverts the input and fires
 * with the original value, which drafts back to `current` and commits nothing.
 */
export function SoundboardColorPicker({
  clipName,
  current,
  selfColor,
  onPick,
  onClose,
}: SoundboardColorPickerProps): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? current;

  function close(): void {
    if (draft && draft !== current) onPick(draft);
    else onClose();
  }

  return (
    <div className="backdrop backdrop--scrim backdrop--nested" onClick={close}>
      <div
        className="soundboard-color-picker"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          close();
        }}
      >
        <div className="soundboard-color-picker__title">Color for &ldquo;{clipName}&rdquo;</div>
        <span className="hint">Custom launchpad tile color. Peers see it too.</span>

        <div className="accent-swatches">
          {USER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              className={`accent-swatch${shown && shown.toLowerCase() === c.toLowerCase() ? ' accent-swatch--active' : ''}`}
              style={{ background: c }}
              onClick={() => onPick(c)}
              aria-label={`Use color ${c}`}
            />
          ))}
          {shown && !USER_COLORS.some((c) => c.toLowerCase() === shown.toLowerCase()) && (
            <button
              type="button"
              className="accent-swatch accent-swatch--active"
              style={{ background: shown }}
              onClick={() => {}}
              aria-label={`Use custom color ${shown}`}
            />
          )}
          <label
            className="accent-swatch accent-swatch--custom"
            aria-label="Pick a custom color"
          >
            +
            <input
              type="color"
              value={shown || selfColor}
              onChange={(e) => setDraft(e.target.value)}
            />
          </label>
        </div>

        <div className="soundboard-color-picker__actions">
          <button
            type="button"
            className="seg-btn"
            disabled={!shown}
            onClick={() => onPick(null)}
          >
            Reset to default
          </button>
          <button type="button" className="seg-btn seg-btn--primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
