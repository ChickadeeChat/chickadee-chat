import { useRef } from 'react';

/**
 * Deliberately NOT `useSidebarResize`, which reports a SCALE of the 272px
 * sidebar base or the mini rail: a panel divider moves TWO quantities at once (the room and a panel, or
 * one panel and the other), so the caller needs the raw delta plus its own start
 * values, and derives any scale from them.
 *
 * `onStart` fires on pointerdown so the caller can snapshot what the drag is
 * relative to; `onDrag` reports the cumulative delta, `commit` true on release.
 * screenX deltas, so the math can't depend on layout reflow under the pointer.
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
