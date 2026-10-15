import { useRef } from 'react';
import { SIDEBAR_BASE_WIDTH } from '@chickadee/shared';
import { sidebarDragCap } from '../lib/panelLayout';
import { resolveSidebarDrag, type SidebarDrag } from '../lib/sidePanels';

/**
 * Drag-to-resize a docked panel's width. Uses screenX (absolute) deltas so the
 * math is independent of layout reflow during the drag; where a drag lands (a
 * full width, or a snap to the mini rail) is `resolveSidebarDrag`'s call.
 *
 * `sign` is which way the panel grows: +1 with a rightward drag, −1 leftward.
 *
 * Returns `navRef` to attach to the resized element and `handleResizeStart` for
 * the drag handle's `onPointerDown`.
 */
export function useSidebarResize<T extends HTMLElement = HTMLElement>(
  allowMini: boolean,
  onResize: (next: SidebarDrag, commit: boolean) => void,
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
    const startWidth = nav?.getBoundingClientRect().width ?? SIDEBAR_BASE_WIDTH;
    const cap = sidebarDragCap();
    handle.setPointerCapture(e.pointerId);
    const resolve = (ev: PointerEvent): SidebarDrag =>
      resolveSidebarDrag(startWidth + sign * (ev.screenX - startX), cap, allowMini);
    // Set on the node, not through React: the drag re-renders nothing for it.
    const onMove = (ev: PointerEvent): void => {
      const next = resolve(ev);
      handle.classList.toggle('sidebar__resize-handle--snap', next.mini);
      onResize(next, false);
    };
    const onUp = (ev: PointerEvent): void => {
      handle.classList.remove('sidebar__resize-handle--snap');
      onResize(resolve(ev), true);
      handle.releasePointerCapture?.(e.pointerId);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
  }

  return { navRef, handleResizeStart };
}
