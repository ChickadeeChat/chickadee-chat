import { useCallback, useEffect, useState } from 'react';
import { overlayOpen } from '../lib/overlays';
import { isTextEntryTarget } from '../lib/textEntry';

export function useFillScreen(args: {
  /** theater && stageStream != null && !compactMode: false forces fill screen off. */
  active: boolean;
}): {
  fillScreen: boolean;
  toggleFillScreen: () => void;
} {
  const { active } = args;
  const [fillScreen, setFillScreen] = useState(false);

  const toggleFillScreen = useCallback(() => {
    setFillScreen((v) => !v);
  }, []);

  // Precondition lost (spotlight released, stream gone, compact mode, room left): bail out.
  useEffect(() => {
    if (!active && fillScreen) setFillScreen(false);
  }, [active, fillScreen]);

  // An open overlay (modal, takeover prompt, a popover) owns Escape, F and F11.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape' && fillScreen && !overlayOpen()) {
        setFillScreen(false);
        return;
      }
      if (!active || overlayOpen() || isTextEntryTarget(document.activeElement)) return;
      if (e.key === 'f' || e.key === 'F' || e.key === 'F11') {
        e.preventDefault();
        setFillScreen((v) => !v);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, fillScreen]);

  return { fillScreen, toggleFillScreen };
}
