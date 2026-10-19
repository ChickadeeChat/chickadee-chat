import { useCallback, useRef, useState } from 'react';
import { hitTestDrop, type BentoDropAction, type DropPane, type DropTab, type Rect } from '../lib/bentoLayout';
import { dropPanel, readPanelLayout } from '../lib/panelLayout';
import { readSetting } from '../lib/settings';
import { isTextEntryTarget } from '../lib/textEntry';
import type { PanelId } from '../lib/sidePanels';

export interface BentoDragState {
  active: boolean;
  dragged: PanelId;
  ghost: Rect | null;
  action: BentoDropAction | null;
  target: PanelId | null;
}

export function useBentoDrag() {
  const [dragState, setDragState] = useState<BentoDragState | null>(null);
  const dragRef = useRef<BentoDragState | null>(null);
  dragRef.current = dragState;

  const handlePointerDown = useCallback((dragged: PanelId, e: React.PointerEvent) => {
    // Left-click only
    if (e.button !== 0) return;

    const targetEl = e.target as HTMLElement;
    if (isTextEntryTarget(targetEl)) return;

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

      // 5px drag threshold so normal clicks on tabs or buttons fire unimpeded
      if (!draggingStarted) {
        if (Math.hypot(dx, dy) < 5) return;
        draggingStarted = true;
      }

      const pointer = { x: ev.clientX, y: ev.clientY };
      const toRect = ({ left, top, width, height }: DOMRect): Rect => ({ left, top, width, height });
      const panes = Array.from(document.querySelectorAll<HTMLElement>('[data-bento-panel]'), (el): DropPane => {
        const rect = toRect(el.getBoundingClientRect());
        // A stacked pane's column is the slot around it; the drop rebuilds that whole column.
        const slot = el.closest<HTMLElement>('[data-bento-slot]');
        return { panel: el.getAttribute('data-bento-panel') as PanelId, rect, columnRect: slot ? toRect(slot.getBoundingClientRect()) : rect };
      });
      const tabs = Array.from(document.querySelectorAll<HTMLElement>('[data-bento-tab]'), (el): DropTab => ({
        panel: el.getAttribute('data-bento-tab') as PanelId,
        rect: toRect(el.getBoundingClientRect()),
      }));
      const result = hitTestDrop(pointer, panes, readSetting('panelLayout'), readPanelLayout().columns, dragged, readSetting('sidebarSide') === 'right', tabs);
      const next: BentoDragState = result
        ? { active: true, dragged, ghost: result.ghostRect, action: result.action, target: result.targetPanel }
        : { active: true, dragged, ghost: null, action: null, target: null };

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
      if (draggingStarted) {
        const swallow = (ev: MouseEvent): void => {
          ev.preventDefault();
          ev.stopPropagation();
          stopSwallow();
        };
        const stopSwallow = (): void => window.removeEventListener('click', swallow, true);
        window.addEventListener('click', swallow, true);
        // The click fires right after pointerup; a gesture cancelled with Escape or a chord produces none.
        setTimeout(stopSwallow, 0);
      }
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
        dropPanel(cur.dragged, cur.target, cur.action);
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
