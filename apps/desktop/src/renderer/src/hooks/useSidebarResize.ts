import { useRef } from 'react';

/** Base width in px that maps to scale 1.0. */
const BASE_WIDTH = 280;

/**
 * Drag-to-resize a docked panel's width. Uses screenX (absolute) deltas so the
 * math is independent of layout reflow during the drag; base 280px maps to the
 * 1.0–2.0 scale.
 *
 * `sign` is which way the panel grows: +1 with a rightward drag, −1 leftward.
 *
 * Returns `navRef` to attach to the resized element and `handleResizeStart` for
 * the drag handle's `onPointerDown`.
 */
export function useSidebarResize<T extends HTMLElement = HTMLElement>(
  widthScale: number,
  onResize: (scale: number, commit: boolean) => void,
  sign: 1 | -1 = 1,
): {
  navRef: React.RefObject<T | null>;
  handleResizeStart: (e: React.PointerEvent<HTMLDivElement>) => void;
} {
  const navRef = useRef<T>(null);

  function handleResizeStart(e: React.PointerEvent<HTMLDivElement>): void {
    e.preventDefault();
    const handle = e.currentTarget;
    const startX = e.screenX;
    const nav = navRef.current;
    const startWidth = nav?.getBoundingClientRect().width ?? BASE_WIDTH * widthScale;
    // A CSS max-width caps the sidebar in a small window; stop the drag there too,
    // or the stored width runs ahead of what is on screen. 'none' parses as NaN.
    const maxWidth = nav ? parseFloat(getComputedStyle(nav).maxWidth) : NaN;
    const maxScale = Number.isFinite(maxWidth) ? Math.min(2.0, maxWidth / BASE_WIDTH) : 2.0;
    handle.setPointerCapture(e.pointerId);
    const scaleFor = (ev: PointerEvent): number =>
      Math.max(1.0, Math.min(maxScale, (startWidth + sign * (ev.screenX - startX)) / BASE_WIDTH));
    const onMove = (ev: PointerEvent): void => onResize(scaleFor(ev), false);
    const onUp = (ev: PointerEvent): void => {
      onResize(scaleFor(ev), true);
      handle.releasePointerCapture?.(e.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
  }

  return { navRef, handleResizeStart };
}
