import { useCallback, useEffect, useRef, useState } from 'react';
import { shouldRevealControlBar } from '../lib/fillScreenLogic';
import { useDismissTimeout } from './useDismissTimeout';

const AUTO_HIDE_MS = 3000;

/**
 * Owns "fill screen" (the CSS-only stage-fills-the-window mode) and the
 * floating bottom control bar's reveal/auto-hide state. Reveal is driven by
 * pointer proximity to the bottom edge (rAF-throttled, mirroring the pointer
 * tracking in SoundboardManager's drag-and-drop) or by directly hovering the
 * bar itself; hiding uses the shared useDismissTimeout countdown so an open
 * ControlBar popover (suppressHide) or hovering the bar never hides it out
 * from under the user.
 */
export function useFillScreen(args: {
  /** theater && stageStream != null && !compactMode — false forces fill screen off. */
  active: boolean;
  /** A ControlBar popover (audio/input-mode/video/reaction/soundboard) is open. */
  suppressHide: boolean;
  /** Some other overlay (modal, takeover prompt, a popover) is open — Escape belongs to it, not us. */
  escapeReserved: boolean;
}): {
  fillScreen: boolean;
  toggleFillScreen: () => void;
  controlBarVisible: boolean;
  onMouseEnterBar: () => void;
  onMouseLeaveBar: () => void;
} {
  const { active, suppressHide, escapeReserved } = args;
  const [fillScreen, setFillScreen] = useState(false);
  const [controlBarVisible, setControlBarVisible] = useState(false);
  const [inRevealZone, setInRevealZone] = useState(false);
  const [hoveringBar, setHoveringBar] = useState(false);

  const hide = useCallback(() => setControlBarVisible(false), []);
  const { arm, cancel } = useDismissTimeout(hide);

  const toggleFillScreen = useCallback(() => {
    setFillScreen((v) => !v);
  }, []);

  // Precondition lost (spotlight released, stream gone, compact mode, room left) — bail out.
  useEffect(() => {
    if (!active && fillScreen) setFillScreen(false);
  }, [active, fillScreen]);

  // Entering fill screen: show the bar once so it's discoverable, then let the
  // normal reveal/hide effect below take over.
  useEffect(() => {
    if (fillScreen) setControlBarVisible(true);
    else {
      setControlBarVisible(false);
      setInRevealZone(false);
      setHoveringBar(false);
      cancel();
    }
  }, [fillScreen, cancel]);

  // Reveal/hide countdown: visible while near the bottom edge or hovering the
  // bar or a popover anchored to it is open; otherwise arm the hide timer.
  useEffect(() => {
    if (!fillScreen) return;
    if (inRevealZone || hoveringBar || suppressHide) {
      cancel();
      setControlBarVisible(true);
    } else {
      arm(AUTO_HIDE_MS);
    }
  }, [fillScreen, inRevealZone, hoveringBar, suppressHide, arm, cancel]);

  const rafRef = useRef<number | null>(null);
  useEffect(() => {
    if (!fillScreen) return undefined;

    function onMouseMove(e: MouseEvent): void {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        setInRevealZone(shouldRevealControlBar(e.clientY, window.innerHeight));
      });
    }

    window.addEventListener('mousemove', onMouseMove);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [fillScreen]);

  useEffect(() => {
    if (!fillScreen) return undefined;

    function onKeyDown(e: KeyboardEvent): void {
      if (e.key === 'Escape' && !escapeReserved) setFillScreen(false);
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fillScreen, escapeReserved]);

  const onMouseEnterBar = useCallback(() => setHoveringBar(true), []);
  const onMouseLeaveBar = useCallback(() => setHoveringBar(false), []);

  return { fillScreen, toggleFillScreen, controlBarVisible, onMouseEnterBar, onMouseLeaveBar };
}
