import { Fragment, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { CircleAlert, X } from 'lucide-react';
import { toAccelerator } from '../lib/accelerator';
import { useDismissTimeout } from '../hooks/useDismissTimeout';

/** How long a rejected combo stays on the button before it returns to prompting. */
const BLOCKED_NOTICE_MS = 2500;
/** Capture gives up after this long without a keydown; any keydown, even a lone modifier, restarts it. */
export const CAPTURE_IDLE_MS = 5000;

/**
 * Click-to-capture keybind control, identical in look + behavior to the
 * Settings → Keybindings rows (shares the .keybind-row / .rebind / .unbind-btn
 * classes). Click the button, press a key to rebind; the X clears it.
 *
 * Modifiers are part of the binding: holding Shift/Ctrl/Alt doesn't commit
 * anything on its own, so "hold Shift, then press F1" captures as `Shift+F1`.
 * A refused combo reports itself on the button rather than silently doing
 * nothing, which would be indistinguishable from a broken control.
 */
export function KeybindRow({
  value,
  onChange,
  clearLabel = 'keybind',
  disabled,
  conflict,
}: {
  value: string;
  onChange: (k: string) => void;
  clearLabel?: string;
  /** Greys out both buttons. Optional so existing always-live call sites are unchanged. */
  disabled?: boolean;
  /** What else claims this key, from useKeybindConflicts. Warns; never blocks. */
  conflict?: string;
}): React.JSX.Element {
  const [capturing, setCapturing] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const clearBlocked = useDismissTimeout(() => setBlocked(null));
  const idle = useDismissTimeout(() => stopCapturing());

  const stopCapturing = (): void => {
    setCapturing(false);
    setBlocked(null);
    clearBlocked.cancel();
    idle.cancel();
  };

  const handleKeyDown = (e: KeyboardEvent): void => {
    e.preventDefault();
    idle.arm(CAPTURE_IDLE_MS);
    const capture = toAccelerator(e);
    if (capture.status === 'ok') {
      onChange(capture.accelerator);
      stopCapturing();
    } else if (capture.status === 'blocked') {
      // Stay in capture mode: the user still needs to pick something.
      setBlocked(capture.reason);
      clearBlocked.arm(BLOCKED_NOTICE_MS);
    }
    // 'pending' is a lone modifier or an unsupported key: keep waiting.
  };

  return (
    <div className="keybind-row">
      <button
        type="button"
        className={`seg-btn rebind${capturing ? ' rebind--active' : ''}`}
        title={blocked ?? undefined}
        disabled={disabled}
        onClick={() => {
          setCapturing(true);
          setBlocked(null);
          clearBlocked.cancel();
          idle.arm(CAPTURE_IDLE_MS);
        }}
        onBlur={stopCapturing}
        onKeyDown={capturing ? handleKeyDown : undefined}
      >
        {blocked ?? (capturing ? 'Press keys…' : value ? (
          // One span: a flex button would make each text run and <wbr> its own unwrappable item.
          <span>{value.split('+').map((part, i) => <Fragment key={i}>{i > 0 && <>+<wbr /></>}{part}</Fragment>)}</span>
        ) : 'Unbound')}
      </button>
      {value && !capturing && (
        <button
          type="button"
          className="btn btn--danger-soft unbind-btn"
          disabled={disabled}
          onClick={() => onChange('')}
          title="Clear keybind"
          aria-label={`Clear ${clearLabel}`}
        >
          <X size={14} />
        </button>
      )}
      {conflict && !capturing && <span className="keybind-row__conflict"><CircleAlert size={12} className="danger-mark" aria-hidden />{conflict}</span>}
    </div>
  );
}
