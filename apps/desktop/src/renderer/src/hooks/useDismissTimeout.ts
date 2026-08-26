import { useCallback, useEffect, useRef } from 'react';

/** The LATEST `onDismiss` is always called, so callers can pass a fresh closure each render. */
export function useDismissTimeout(onDismiss: () => void): {
  arm: (delayMs: number) => void;
  cancel: () => void;
} {
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbackRef = useRef(onDismiss);
  callbackRef.current = onDismiss;

  const cancel = useCallback((): void => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const arm = useCallback(
    (delayMs: number): void => {
      cancel();
      timeoutRef.current = setTimeout(() => callbackRef.current(), delayMs);
    },
    [cancel],
  );

  useEffect(() => cancel, [cancel]);

  return { arm, cancel };
}
