import { useCallback, useRef } from 'react';

/**
 * A callback ref that lets a vertical mouse wheel scroll a horizontal row. Native,
 * because React attaches wheel listeners passively and preventDefault would not land.
 */
export function useWheelScrollX(): (el: HTMLElement | null) => void {
  const detach = useRef<(() => void) | null>(null);
  return useCallback((el: HTMLElement | null) => {
    detach.current?.();
    detach.current = null;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      if (e.deltaY === 0 || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    detach.current = () => el.removeEventListener('wheel', onWheel);
  }, []);
}
