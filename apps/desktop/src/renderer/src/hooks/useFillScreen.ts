import { useCallback, useEffect, useState } from 'react';
import { isTextEntryTarget } from '../lib/soundboardPositions';

export function useFillScreen(args: {
  /** theater && stageStream != null && !compactMode — false forces fill screen off. */
  active: boolean;
  /** Some other overlay (modal, takeover prompt, a popover) is open — Escape belongs to it, not us. */
  escapeReserved: boolean;
}): {
  fillScreen: boolean;
  toggleFillScreen: () => void;
} {
  const { active, escapeReserved } = args;
  const [fillScreen, setFillScreen] = useState(false);

  const toggleFillScreen = useCallback(() => {
    setFillScreen((v) => !v);
  }, []);

  // Precondition lost (spotlight released, stream gone, compact mode, room left) — bail out.
  useEffect(() => {
    if (!active && fillScreen) setFillScreen(false);
  }, [active, fillScreen]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape' && fillScreen && !escapeReserved) {
        setFillScreen(false);
        return;
      }
      if (!active || escapeReserved || isTextEntryTarget(document.activeElement)) return;
      if (e.key === 'f' || e.key === 'F' || e.key === 'F11') {
        e.preventDefault();
        setFillScreen((v) => !v);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, fillScreen, escapeReserved]);

  return { fillScreen, toggleFillScreen };
}
