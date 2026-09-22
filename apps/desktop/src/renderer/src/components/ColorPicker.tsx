import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, Shuffle, X } from 'lucide-react';
import { useSetting } from '../hooks/useSetting';
import { readSetting } from '../lib/settings';
import { MAX_CUSTOM_COLORS, randomAccentColor, rememberColor, rememberRandomColor, replaceCustomColor, SELF_COLOR, USER_COLORS } from '../lib/userColors';

interface ColorPickerProps {
  /** The selected color ('#rrggbb'); '' or null when nothing is picked. */
  value: string | null;
  /** A swatch was clicked — or, unless `onDraft` is given, the OS chooser moved. */
  onPick: (color: string) => void;
  /**
   * Live value from the OS chooser; defaults to `onPick`. Only a caller whose
   * commit tears this component down needs it — the chooser dies with the
   * input, so the first twitch of the wheel would otherwise win.
   */
  onDraft?: (color: string) => void;
  /** Seeds the OS chooser when nothing is picked yet. */
  fallback: string;
  /** Names the thing being colored in the swatch labels, e.g. 'accent color'. */
  label: string;
  /** Offers a Random button; what it rolls is remembered like a mixed color. */
  random?: boolean;
  /** Offers a Reset button to return to default/unset color. */
  onReset?: () => void;
  /** Trailing actions (Random / Reset), at the end of the custom row. */
  children?: React.ReactNode;
}

/** A saved swatch being re-mixed; `from` is the color it held when the chooser opened. */
interface Edit {
  index: number;
  from: string;
  color: string;
}

/**
 * The one color picker: a row of curated presets over a row of the user's own
 * remembered picks. The custom row is `PersistedSettings.customColors`, shared
 * by every picker in the app, so a color mixed for an avatar ring is one click
 * away on a soundboard tile.
 *
 * The add slot IS the new swatch while it is being mixed: the OS chooser fires
 * continuously as the wheel is dragged, and the drafted color fills the slot in
 * place, graduating into a saved swatch to its left only once the chooser
 * closes. Promoting it any earlier — on a timer, or on the input's own `change`
 * — makes the swatch jump mid-drag, and at the cap it unmounts the `<input>`
 * the still-open dialog belongs to, killing it under the user's cursor. One
 * session therefore contributes at most one color, so that can only happen
 * once the dialog is already gone.
 *
 * Double-clicking a saved swatch re-mixes it the same way, recoloring it in
 * place and saving over it once the chooser closes. Each saved swatch carries
 * its own input instead of sharing one moved into place on open: Chromium
 * reads the input's box without running layout when the chooser opens, so a
 * moved input anchors the chooser wherever it sat at the last layout.
 */
export function ColorPicker({
  value,
  onPick,
  onDraft,
  fallback,
  label,
  random,
  onReset,
  children,
}: ColorPickerProps): React.JSX.Element {
  const [customColors, setCustomColors] = useSetting('customColors');
  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  const [editing, setEditing] = useState<Edit | null>(null);
  const editRef = useRef<Edit | null>(null);
  const [deletedColor, setDeletedColor] = useState<string | null>(null);
  const addRef = useRef<HTMLLabelElement>(null);
  const canAdd = customColors.length < MAX_CUSTOM_COLORS;

  const commit = useCallback(() => {
    const color = pendingRef.current;
    if (!color) return;
    pendingRef.current = null;
    setPending(null);
    // Through the store, not the render's closure: a commit can land from an
    // event listener attached renders ago.
    setCustomColors(rememberColor(readSetting('customColors'), color));
  }, [setCustomColors]);

  const commitEdit = useCallback(() => {
    const edit = editRef.current;
    if (!edit) return;
    editRef.current = null;
    setEditing(null);
    if (edit.color !== edit.from) {
      setCustomColors(replaceCustomColor(readSetting('customColors'), edit.index, edit.color));
    }
  }, [setCustomColors]);

  useEffect(() => {
    // What ends a mix: a press anywhere but the add slot (the user moving on),
    // or the window coming back if the chooser took focus away — Chromium's
    // color picker is an in-process page popup that leaves the window focused,
    // so the second only covers hosts where it is a real modal. The element's
    // own `change` is NOT a candidate: Chromium fires it on every mouse-up
    // INSIDE the chooser, which graduates a swatch per drag stroke and, at the
    // cap, unmounts the input under the open dialog. Pressing the slot itself
    // resumes the same draft, deliberately: graduating there could unmount the
    // input before the chooser opens. A re-mix ends on any press, the slot
    // included: committing one never changes the row's length, so it cannot
    // unmount the slot.
    const end = (): void => {
      commit();
      commitEdit();
    };
    const outside = (e: PointerEvent): void => {
      commitEdit();
      if (!addRef.current?.contains(e.target as Node)) commit();
    };
    window.addEventListener('focus', end);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      window.removeEventListener('focus', end);
      document.removeEventListener('pointerdown', outside, true);
      end();
    };
  }, [commit, commitEdit]);

  const shown = (value || '').toLowerCase();
  const listed = [...USER_COLORS, ...customColors].some((c) => c.toLowerCase() === shown);

  function swatch(
    color: string,
    key = color,
    onEdit?: React.MouseEventHandler<HTMLButtonElement>,
  ): React.JSX.Element {
    return (
      <button
        key={key}
        type="button"
        className={`accent-swatch${color.toLowerCase() === shown ? ' accent-swatch--active' : ''}`}
        style={{ background: color }}
        onClick={() => {
          setDeletedColor(null);
          onPick(color);
        }}
        onDoubleClick={onEdit}
        aria-label={`Use ${label} ${color}`}
      />
    );
  }

  function draft(next: string): void {
    setDeletedColor(null);
    const color = next.toLowerCase();
    pendingRef.current = color;
    setPending(color);
    (onDraft ?? onPick)(color);
  }

  function startEdit(index: number, color: string, input: HTMLInputElement): void {
    setDeletedColor(null);
    const from = color.toLowerCase();
    editRef.current = { index, from, color: from };
    input.showPicker();
  }

  function draftEdit(next: string): void {
    if (!editRef.current) return;
    const edit = { ...editRef.current, color: next.toLowerCase() };
    editRef.current = edit;
    setEditing(edit);
    (onDraft ?? onPick)(edit.color);
  }

  return (
    <div className="color-picker">
      <div className="accent-swatches">{USER_COLORS.map((c) => swatch(c))}</div>
      <div className="accent-swatches">
        {customColors.map((c, i) => (
          // Sibling, not nested: a <button> inside a <button> is invalid and
          // the inner one would never receive the click.
          <span key={`${c}-${i}`} className="color-picker__saved">
            {/* Keyed on the saved color, not the draft: while this box anchors
                an open chooser, only attributes may change inside it (see the
                add slot below). */}
            {swatch(editing?.index === i ? editing.color : c, c, (e) =>
              startEdit(i, c, e.currentTarget.nextElementSibling as HTMLInputElement),
            )}
            <input
              type="color"
              defaultValue={c}
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => draftEdit(e.target.value)}
            />
            <button
              type="button"
              className="color-picker__forget"
              title="Forget this color"
              aria-label={`Forget the custom color ${c}`}
              onClick={() => {
                const lower = c.toLowerCase();
                setCustomColors(customColors.filter((_, idx) => idx !== i));
                setDeletedColor(lower);
                if (editing?.index === i) {
                  editRef.current = null;
                  setEditing(null);
                }
                if (lower === shown) {
                  const candidate =
                    fallback && fallback.toLowerCase() !== lower
                      ? fallback
                      : SELF_COLOR;
                  const nextFallback =
                    candidate.toLowerCase() !== lower
                      ? candidate
                      : USER_COLORS[1];
                  (onDraft ?? onPick)(nextFallback);
                }
              }}
            >
              <X size={9} />
            </button>
          </span>
        ))}
        {shown && !listed && shown !== pending && shown !== editing?.color && shown !== deletedColor && (
          <button
            type="button"
            className="accent-swatch accent-swatch--active"
            style={{ background: shown }}
            onClick={() => onPick(shown)}
            aria-label={`Use custom ${label} ${shown}`}
          />
        )}
        {canAdd && (
          <label
            ref={addRef}
            className={`accent-swatch accent-swatch--custom${pending ? ' accent-swatch--active accent-swatch--filled' : ''}`}
            style={pending ? { background: pending } : undefined}
            aria-label={pending ? `Custom ${label} ${pending}` : `Pick a custom ${label}`}
          >
            {/* The glyph stays mounted and --custom stays on: while a draft is
                held, ONLY attributes may change. Removing this text node — or
                dropping --custom, which flips the label out of flex layout —
                closes the OS chooser anchored to this box on the first click
                inside it. Attribute churn is fine; the draft's own color and
                label update on every wheel movement. */}
            +
            <input
              type="color"
              value={pending || shown || fallback}
              onChange={(e) => draft(e.target.value)}
            />
          </label>
        )}
        {onReset && (
          <button
            type="button"
            className="accent-swatch accent-swatch--action"
            title={`Reset ${label} to default`}
            aria-label={`Reset ${label} to default`}
            onClick={onReset}
          >
            <RotateCcw size={14} />
          </button>
        )}
        {random && (
          <button
            type="button"
            className="accent-swatch accent-swatch--action"
            title={`Roll random ${label}`}
            aria-label={`Roll random ${label}`}
            onClick={() => {
              const color = randomAccentColor();
              setCustomColors(rememberRandomColor(readSetting('customColors'), color));
              onPick(color);
            }}
          >
            <Shuffle size={14} />
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
