import { useRef } from 'react';

/** Base width in px that maps to scale 1.0 — same for the sidebar and the chat panel. */
const BASE_WIDTH = 280;

/**
 * Drag-to-resize a docked panel's width. Uses screenX (absolute) deltas so the
 * math is independent of layout reflow during the drag; base 280px maps to the
 * 1.0–2.0 scale.
 *
 * `sign` is which way the panel grows: the sidebar and a left-docked chat panel
 * grow with a rightward drag (+1), a right-docked chat panel grows with a
 * leftward one (−1). Shared by both consumers — `ChatPanel` used to carry a
 * hand-copied second implementation of exactly this.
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
    const startWidth = navRef.current?.getBoundingClientRect().width ?? BASE_WIDTH * widthScale;
    handle.setPointerCapture(e.pointerId);
    const scaleFor = (ev: PointerEvent): number =>
      Math.max(1.0, Math.min(2.0, (startWidth + sign * (ev.screenX - startX)) / BASE_WIDTH));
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
