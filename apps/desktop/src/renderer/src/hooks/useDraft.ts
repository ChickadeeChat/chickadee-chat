import { useRef, useState } from 'react';

export interface DraftOptions {
  /** '' commits instead of reverting: where empty means something (the default server, no secret, a cleared status or name). */
  allowEmpty?: boolean;
  /** A message refuses the trimmed draft: it stays on screen under the message and nothing commits. */
  validate?: (text: string) => string | null;
  /** Applied to every keystroke. */
  format?: (raw: string) => string;
  /** After every blur: committed, reverted, refused or untouched. */
  onSettle?: () => void;
}

/**
 * Draft for an in-place text field. Shows `value` until the first keystroke, so
 * a change made elsewhere shows through; from then on the draft wins until blur
 * or Escape.
 */
export function useDraft(
  value: string,
  commit: (text: string) => void,
  opts: DraftOptions = {},
): {
  inputProps: {
    value: string;
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onBlur: () => void;
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  };
  error: string | null;
} {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // beside the state: Enter and Escape blur() inside their own handler, so onBlur runs before a state update lands
  const draftRef = useRef<string | null>(null);

  function setBoth(next: string | null): void {
    draftRef.current = next;
    setDraft(next);
  }

  function onChange(e: React.ChangeEvent<HTMLInputElement>): void {
    setBoth(opts.format ? opts.format(e.target.value) : e.target.value);
    setError(null);
  }

  function onBlur(): void {
    if (draftRef.current !== null) {
      const trimmed = draftRef.current.trim();
      const refusal = !trimmed && !opts.allowEmpty ? null : opts.validate?.(trimmed);
      if (refusal) {
        setError(refusal);
      } else {
        setBoth(null);
        if ((trimmed || opts.allowEmpty) && trimmed !== value) commit(trimmed);
      }
    }
    opts.onSettle?.();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter') {
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      setBoth(null);
      setError(null);
      e.currentTarget.blur();
    }
  }

  return { inputProps: { value: draft ?? value, onChange, onBlur, onKeyDown }, error };
}
