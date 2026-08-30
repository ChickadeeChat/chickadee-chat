import { useState } from 'react';
import { ColorPicker } from '../ColorPicker';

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
 * This is the one ColorPicker caller that takes `onDraft`: a commit persists the
 * manifest (a synchronous write in main) and re-broadcasts it space-wide, so
 * committing per `input` event would fan one wheel drag out to every space
 * member. Holding the draft until close is also independent of which DOM event
 * the OS chooser fires and when — `change` is not a dependable "done" signal.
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

        <ColorPicker
          value={shown}
          onPick={onPick}
          onDraft={setDraft}
          fallback={selfColor}
          label="color"
        />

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
