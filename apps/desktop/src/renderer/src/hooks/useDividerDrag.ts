import { useRef } from 'react';

/**
 * Drag a divider between two side-by-side regions, reporting the raw pointer
 * delta from where the drag started.
 *
 * Deliberately NOT `useSidebarResize`: that one reports a 1.0–2.0 *scale* of a
 * 280px base, which suits a single panel whose width is the thing being set. A
 * panel divider moves TWO quantities at once (the room and a panel, or one panel
 * and the other), so the caller needs the delta and its own start values — the
 * scale is derived from them, not the other way round.
 *
 * `onStart` fires once on pointerdown so the caller can snapshot what the drag
 * is relative to; `onDrag` then reports the cumulative delta, with `commit` true
 * on release (the persist-on-settle split every other resize here uses).
 *
 * screenX deltas, like `useSidebarResize`: the math must not depend on layout
 * reflow happening underneath the pointer mid-drag.
 */
export function useDividerDrag(handlers: {
  onStart: () => void;
  onDrag: (deltaPx: number, commit: boolean) => void;
}): { handleDragStart: (e: React.PointerEvent<HTMLDivElement>) => void } {
  // Through a ref so a re-render mid-drag (every move re-renders) can't leave the
  // listeners calling a stale closure.
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  function handleDragStart(e: React.PointerEvent<HTMLDivElement>): void {
    e.preventDefault();
    const handle = e.currentTarget;
    const startX = e.screenX;
    handlersRef.current.onStart();
    handle.setPointerCapture(e.pointerId);
    const onMove = (ev: PointerEvent): void => handlersRef.current.onDrag(ev.screenX - startX, false);
    const onUp = (ev: PointerEvent): void => {
      handlersRef.current.onDrag(ev.screenX - startX, true);
      handle.releasePointerCapture?.(e.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
  }

  return { handleDragStart };
}
