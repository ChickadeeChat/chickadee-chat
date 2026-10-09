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
    e.preventDefault();
    e.stopPropagation();

    const initial: BentoDragState = {
      active: true,
      dragged,
      ghost: null,
      action: null,
      target: null,
    };
    setDragState(initial);

    const onPointerMove = (ev: PointerEvent): void => {
      const cur = dragRef.current;
      if (!cur) return;

      const pointer = { x: ev.clientX, y: ev.clientY };
      const candidates = document.querySelectorAll<HTMLElement>('[data-bento-panel]');
      let matched = false;

      for (const el of Array.from(candidates)) {
        const id = el.getAttribute('data-bento-panel') as PanelId | null;
        if (!id || id === cur.dragged) continue;

        const b = el.getBoundingClientRect();
        const targetRect: Rect = {
          left: b.left,
          top: b.top,
          width: b.width,
          height: b.height,
        };

        const result = resolveDropTarget(pointer, targetRect);
        if (result) {
          matched = true;
          setDragState({
            active: true,
            dragged: cur.dragged,
            ghost: result.ghostRect,
            action: result.action,
            target: id,
          });
          break;
        }
      }

      if (!matched && cur.ghost !== null) {
        setDragState({
          active: true,
          dragged: cur.dragged,
          ghost: null,
          action: null,
          target: null,
        });
      }
    };

    const onPointerUp = (): void => {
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
