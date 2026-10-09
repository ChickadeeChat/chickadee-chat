import { useCallback, useRef, useState } from 'react';
import {
  resolveDropTarget,
  type BentoDropAction,
  type Rect,
} from '../lib/bentoLayout';
import type { PanelId } from '../lib/sidePanels';

export interface BentoDragState {
  active: boolean;
  dragged: PanelId;
  ghost: Rect | null;
  action: BentoDropAction | null;
  target: PanelId | null;
}

export function useBentoDrag(onDrop: (dragged: PanelId, target: PanelId, action: BentoDropAction) => void) {
  const [dragState, setDragState] = useState<BentoDragState | null>(null);
  const dragRef = useRef<BentoDragState | null>(null);
  dragRef.current = dragState;

  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const handlePointerDown = useCallback((dragged: PanelId, e: React.PointerEvent) => {
    // Left-click only
    if (e.button !== 0) return;

    const targetEl = e.target as HTMLElement;
    const isDragHandle = !!targetEl.closest('.bento-drag-handle');
    const isInteractive = !!targetEl.closest('input, textarea, select, .soundboard-panel__bank, .soundboard-panel__settings-btn, .search-field__clear');
    if (!isDragHandle && isInteractive) return;

    const startX = e.clientX;
    const startY = e.clientY;
    let draggingStarted = false;
    const captureTarget = targetEl;

    try {
      captureTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const onPointerMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      // 4px drag threshold so normal clicks on tabs or buttons fire unimpeded
      if (!draggingStarted) {
        if (Math.hypot(dx, dy) < 4) return;
        draggingStarted = true;
      }

      const pointer = { x: ev.clientX, y: ev.clientY };
      const candidates = document.querySelectorAll<HTMLElement>('[data-bento-panel]');
      let matched = false;

      for (const el of Array.from(candidates)) {
        const id = el.getAttribute('data-bento-panel') as PanelId | null;
        if (!id || id === dragged) continue;

        const b = el.getBoundingClientRect();
        const targetRect: Rect = {
          left: b.left,
          top: b.top,
          width: b.width,
          height: b.height,
        };

        const result = resolveDropTarget(pointer, targetRect, id);
        if (result) {
          matched = true;
          setDragState({
            active: true,
            dragged,
            ghost: result.ghostRect,
            action: result.action,
            target: id,
          });
          break;
        }
      }

      if (!matched) {
        setDragState({
          active: true,
          dragged,
          ghost: null,
          action: null,
          target: null,
        });
      }
    };

    const onPointerUp = (ev: PointerEvent): void => {
      try {
        captureTarget.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      const cur = dragRef.current;
      if (cur?.action && cur.target) {
        onDropRef.current(cur.dragged, cur.target, cur.action);
      }
      setDragState(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }, []);

  return { dragState, startBentoDrag: handlePointerDown };
}
