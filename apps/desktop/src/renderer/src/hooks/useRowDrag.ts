import { useEffect, useRef, useState } from 'react';

const SLOP = 4; // px of travel before a press on a row's button becomes a drag

interface DragStart { id: string; x: number; y: number }
export interface DropOver { id: string; after: boolean }

/**
 * Pointer-events drag over the rows carrying `attr` (not native DnD: see SoundboardManager).
 * `axis` is the direction the list runs: 'x' splits a grid's tiles left/right.
 */
export function useRowDrag(attr: string, onReorder?: (id: string, beforeId: string | null, over: DropOver) => void, axis: 'x' | 'y' = 'y'): {
  draggingId: string | null;
  over: DropOver | null;
  onPointerDown: ((id: string, e: React.PointerEvent) => void) | undefined;
} {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [over, setOver] = useState<DropOver | null>(null);
  const [start, setStart] = useState<DragStart | null>(null);
  const reorderRef = useRef(onReorder);
  reorderRef.current = onReorder;

  useEffect(() => {
    if (!start) return;
    let dragging = false;
    let target: { row: Element; after: boolean } | null = null;
    let rafId: number | null = null;
    let pending: { x: number; y: number } | null = null;

    function apply(x: number, y: number): void {
      const row = document.elementFromPoint(x, y)?.closest(`[${attr}]`);
      if (!row || row.getAttribute(attr) === start!.id) {
        target = null;
        setOver(null);
        return;
      }
      const rect = row.getBoundingClientRect();
      // Midpoint split: otherwise the last row's "after" slot is unreachable.
      const after = axis === 'x' ? x >= rect.left + rect.width / 2 : y >= rect.top + rect.height / 2;
      target = { row, after };
      const id = row.getAttribute(attr)!;
      setOver((o) => (o && o.id === id && o.after === after ? o : { id, after }));
    }

    function onMove(e: PointerEvent): void {
      if (!dragging) {
        if (Math.hypot(e.clientX - start!.x, e.clientY - start!.y) <= SLOP) return;
        dragging = true;
        setDraggingId(start!.id);
        document.body.classList.add('row-dragging');
      }
      pending = { x: e.clientX, y: e.clientY };
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (pending) apply(pending.x, pending.y);
      });
    }

    function finish(e: PointerEvent): void {
      if (dragging) {
        if (e.type === 'pointerup' && target) {
          const next = target.after ? target.row.nextElementSibling?.closest(`[${attr}]`) : target.row;
          reorderRef.current?.(start!.id, next?.getAttribute(attr) ?? null, { id: target.row.getAttribute(attr)!, after: target.after });
        }
        // The release lands on a row's button, whose click would join the room or switch the Space.
        const stop = (ev: MouseEvent): void => {
          ev.stopPropagation();
          ev.preventDefault();
        };
        window.addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
      }
      setStart(null);
      setDraggingId(null);
      setOver(null);
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.body.classList.remove('row-dragging');
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  return {
    draggingId,
    over,
    onPointerDown: onReorder
      ? (id, e) => {
        if (e.button === 0) setStart({ id, x: e.clientX, y: e.clientY });
      }
      : undefined,
  };
}
