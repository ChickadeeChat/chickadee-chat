import { useCallback, useEffect, useRef, useState } from 'react';
import { shouldRevealControlBar } from '../lib/fillScreenLogic';
import { isTextEntryTarget } from '../lib/soundboardPositions';
import { useDismissTimeout } from './useDismissTimeout';

const AUTO_HIDE_MS = 1500;

/**
 * Reveal is driven by pointer proximity to the bottom edge (rAF-throttled) or by
 * hovering the bar; hiding runs through useDismissTimeout, so an open popover
 * (suppressHide) or a hovered bar never hides out from under the user.
 */
export function useFillScreen(args: {
  /** theater && stageStream != null && !compactMode — false forces fill screen off. */
  active: boolean;
  /** A ControlBar popover (audio/input-mode/video/reaction) is open. */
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

    // A pointer that leaves the window (or a window that loses focus) sends no
    // further mousemove, so a reveal latched near the bottom edge would hold the
    // bar up forever. Both hold flags are cleared, since the exit can happen
    // straight off the bar itself. Drop any queued frame too: it carries the
    // last in-window position and would re-latch the zone right after.
    function releasePointer(): void {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setInRevealZone(false);
      setHoveringBar(false);
    }

    window.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseleave', releasePointer);
    window.addEventListener('blur', releasePointer);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', releasePointer);
      window.removeEventListener('blur', releasePointer);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [fillScreen]);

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

  const onMouseEnterBar = useCallback(() => setHoveringBar(true), []);
  const onMouseLeaveBar = useCallback(() => setHoveringBar(false), []);

  return { fillScreen, toggleFillScreen, controlBarVisible, onMouseEnterBar, onMouseLeaveBar };
}
