import { useCallback, useMemo, useRef, useState } from 'react';
import { useDismissTimeout } from './useDismissTimeout';

export const ARM_MS = 4000;

/** First `press` arms for ARM_MS; a second press while armed disarms and confirms. */
export function useArmThenConfirm(): {
  armed: boolean;
  press: (confirm: () => void) => void;
  disarm: () => void;
} {
  const [armed, setArmed] = useState(false);
  const armedAt = useRef(0);
  const { arm, cancel } = useDismissTimeout(() => setArmed(false));

  const disarm = useCallback((): void => {
    cancel();
    setArmed(false);
  }, [cancel]);

  const press = useCallback(
    (confirm: () => void): void => {
      if (armed) {
        // The second click of a double-click: those land ~100-250 ms apart, a deliberate one later.
        if (Date.now() - armedAt.current < 300) return;
        disarm();
        confirm();
        return;
      }
      armedAt.current = Date.now();
      setArmed(true);
      arm(ARM_MS);
    },
    [armed, disarm, arm],
  );

  return useMemo(() => ({ armed, press, disarm }), [armed, press, disarm]);
}
