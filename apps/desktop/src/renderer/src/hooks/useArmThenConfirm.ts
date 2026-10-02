import { useCallback, useMemo, useState } from 'react';
import { useDismissTimeout } from './useDismissTimeout';

/** First `press` arms for `ms`; a second press while armed disarms and confirms. */
export function useArmThenConfirm(ms = 4000): {
  armed: boolean;
  press: (confirm: () => void) => void;
  disarm: () => void;
} {
  const [armed, setArmed] = useState(false);
  const { arm, cancel } = useDismissTimeout(() => setArmed(false));

  const disarm = useCallback((): void => {
    cancel();
    setArmed(false);
  }, [cancel]);

  const press = useCallback(
    (confirm: () => void): void => {
      if (armed) {
        disarm();
        confirm();
        return;
      }
      setArmed(true);
      arm(ms);
    },
    [armed, disarm, arm, ms],
  );

  return useMemo(() => ({ armed, press, disarm }), [armed, press, disarm]);
}
