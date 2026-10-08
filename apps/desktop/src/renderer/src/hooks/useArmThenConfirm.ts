import { useCallback, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useDismissTimeout } from './useDismissTimeout';

export const ARM_MS = 4000;

/** First `press` arms for `ms`; a second press while armed disarms and confirms. */
export function useArmThenConfirm(ms = ARM_MS): {
  armed: boolean;
  press: (confirm: () => void) => void;
  disarm: () => void;
  bind: (confirm: () => void) => {
    onClick: () => void;
    onBlur: () => void;
    'data-armed': true | undefined;
    style: CSSProperties | undefined;
  };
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
        // The second click of a double-click; 500 ms = Windows' default double-click time.
        if (Date.now() - armedAt.current < 500) return;
        disarm();
        confirm();
        return;
      }
      armedAt.current = Date.now();
      setArmed(true);
      arm(ms);
    },
    [armed, disarm, arm, ms],
  );

  return useMemo(
    () => ({
      armed,
      press,
      disarm,
      bind: (confirm: () => void) => ({
        onClick: () => press(confirm),
        onBlur: disarm,
        'data-armed': armed || undefined,
        style: armed ? ({ '--arm-ms': `${ms}ms` } as CSSProperties) : undefined,
      }),
    }),
    [armed, press, disarm, ms],
  );
}
