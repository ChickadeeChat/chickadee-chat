import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Clamp a cursor-anchored menu so it stays fully on screen.
 *
 * Pure (viewport dims passed in) so it's unit-testable in node, mirroring
 * `computeChevronPosition`. Unlike that one this doesn't centre on an anchor —
 * a context menu hangs down-right from the cursor and only flips when there
 * isn't room, which is the platform convention everywhere.
 */
export function computeContextMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): { left: number; top: number } {
  // Prefer down-right; flip to the other side of the cursor if it wouldn't fit,
  // then clamp so a menu taller than the viewport still starts on screen.
  const left = x + width + margin > viewportWidth ? Math.max(margin, x - width) : x;
  const top = y + height + margin > viewportHeight ? Math.max(margin, y - height) : y;
  return {
    left: Math.max(margin, Math.min(left, viewportWidth - width - margin)),
    top: Math.max(margin, Math.min(top, viewportHeight - height - margin)),
  };
}

interface ContextMenuProps {
  /** Cursor position the menu hangs from. */
  x: number;
  y: number;
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * Shared scaffolding for cursor-anchored right-click menus: a full-screen
 * backdrop that closes on click AND on a second right-click (preventDefault'd,
 * so the native Electron menu never appears) around a positioned menu surface.
 *
 * `UserContextMenu` and `RoomContextMenu` were two hand-copies of this block and
 * now both build on it, which also gets them two things neither had:
 *
 * - **Viewport clamping.** Both wrote the raw `clientX/clientY` into inline
 *   `left`/`top`, so a menu opened near the bottom or right edge ran off screen.
 *   That's routine for a chat message (the newest messages sit at the panel's
 *   bottom edge, which is exactly where you right-click).
 * - **Escape to close**, via focus on the menu root — no window-level listener,
 *   so nothing has to be added to the shell's `escapeReserved` set.
 */
export function ContextMenu({ x, y, onClose, children }: ContextMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  // Hidden for the first frame so the menu can be measured before it's placed —
  // its height depends on how many items the caller rendered.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos(computeContextMenuPosition(x, y, width, height, window.innerWidth, window.innerHeight));
    el.focus();
  }, [x, y]);

  return (
    <div
      className="backdrop backdrop--dropdown"
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        ref={menuRef}
        className="ctx-menu menu-surface"
        style={{
          left: pos?.left ?? x,
          top: pos?.top ?? y,
          visibility: pos ? 'visible' : 'hidden',
        }}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
