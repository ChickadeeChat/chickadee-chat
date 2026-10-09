import { useCallback, useRef, useState } from 'react';
import {
  isNoOpDrop,
  resolveDropTarget,
  type BentoDropAction,
  type BentoLayoutState,
  type Rect,
} from '../lib/bentoLayout';
import type { PanelId } from '../lib/sidePanels';

const DROP_ACTIONS = ['split-top', 'tab-merge', 'split-bottom'] as const;

export interface BentoDragState {
  active: boolean;
  dragged: PanelId;
  ghost: Rect | null;
  action: BentoDropAction | null;
  target: PanelId | null;
}

export function useBentoDrag(
  layout: BentoLayoutState,
  onDrop: (dragged: PanelId, target: PanelId, action: BentoDropAction) => void,
) {
  const [dragState, setDragState] = useState<BentoDragState | null>(null);
  const dragRef = useRef<BentoDragState | null>(null);
  dragRef.current = dragState;

  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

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
    const pointerId = e.pointerId;

    try {
      captureTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const onPointerMove = (ev: PointerEvent): void => {
      // Any other button joining in (a chorded press reaches us as a move, not a down) cancels.
      if (ev.buttons !== 1) {
        end(false);
        return;
      }

      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;

      // 4px drag threshold so normal clicks on tabs or buttons fire unimpeded
      if (!draggingStarted) {
        if (Math.hypot(dx, dy) < 4) return;
        draggingStarted = true;
      }

      const pointer = { x: ev.clientX, y: ev.clientY };
      const candidates = document.querySelectorAll<HTMLElement>('[data-bento-panel]');
      let next: BentoDragState = { active: true, dragged, ghost: null, action: null, target: null };

      for (const el of Array.from(candidates)) {
        const id = el.getAttribute('data-bento-panel') as PanelId | null;
        if (!id || id === dragged) continue;

        const toRect = ({ left, top, width, height }: DOMRect): Rect => ({ left, top, width, height });
        const targetRect = toRect(el.getBoundingClientRect());
        // A stacked target's column is the slot around it; the drop rebuilds that whole column.
        const slot = el.parentElement?.closest<HTMLElement>('.bento-slot');
        const columnRect = slot ? toRect(slot.getBoundingClientRect()) : targetRect;

        const blocked = DROP_ACTIONS.find((a) => isNoOpDrop(layoutRef.current, dragged, id, a));
        const result = resolveDropTarget(pointer, targetRect, id, blocked, columnRect);
        if (result) {
          next = { active: true, dragged, ghost: result.ghostRect, action: result.action, target: id };
          break;
        }
      }

      // Layout is frozen mid-drag, so the ghost only moves when the zone does; skip App re-renders on every move.
      const cur = dragRef.current;
      if (cur && cur.action === next.action && cur.target === next.target) return;
      dragRef.current = next;
      setDragState(next);
    };

    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key !== 'Escape') return;
      // Capture phase, so the Escape cancels only the drag, not a modal or panel behind it.
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };

    // The right-click that cancelled the drag fires contextmenu on release, after
    // the gesture ended; swallow that one, and give up at the next fresh press.
    const blockContextMenu = (ev: MouseEvent): void => {
      ev.preventDefault();
      ev.stopPropagation();
      unblockContextMenu();
    };
    const unblockContextMenu = (): void => {
      window.removeEventListener('contextmenu', blockContextMenu, true);
      window.removeEventListener('pointerdown', unblockContextMenu, true);
    };

    const onPointerUp = (): void => end(true);
    const onPointerCancel = (): void => end(false);

    const end = (drop: boolean): void => {
      try {
        captureTarget.releasePointerCapture(pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('keydown', onKeyDown, true);
      if (drop) unblockContextMenu();
      else window.addEventListener('pointerdown', unblockContextMenu, true);

      const cur = dragRef.current;
      if (drop && cur?.action && cur.target) {
        onDropRef.current(cur.dragged, cur.target, cur.action);
      }
      dragRef.current = null;
      setDragState(null);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('contextmenu', blockContextMenu, true);
  }, []);

  return { dragState, startBentoDrag: handlePointerDown };
}
