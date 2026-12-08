import { useCallback, useEffect, useRef, useState } from 'react';

export type BarMenu = 'input' | 'output' | 'inputMode' | 'video' | 'reaction';

/** One popover at a time: opening a menu replaces whichever was open. */
export function useControlBarMenus(inRoom: boolean, compact: boolean) {
  const [open, setOpen] = useState<{ menu: BarMenu; anchor: DOMRect } | null>(null);

  // Entering or leaving a room, or toggling compact mode, moves or hides the bar's buttons (the stage group comes and goes), so an open menu would point at nothing.
  const layout = useRef({ inRoom, compact });
  useEffect(() => {
    if (layout.current.inRoom !== inRoom || layout.current.compact !== compact) setOpen(null);
    layout.current = { inRoom, compact };
  }, [inRoom, compact]);

  const reactionCloseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reactionHasEnteredPopoverRef = useRef(false);

  /** Opens `menu`, or closes it while it is the open one, so its trigger toggles it. */
  const toggleMenu = useCallback((menu: BarMenu, anchor: DOMRect) => setOpen((o) => (o?.menu === menu ? null : { menu, anchor })), []);
  const close = useCallback(() => setOpen(null), []);
  /** Closes `menu` only while it is the open one, never a menu opened since. */
  const closeMenu = useCallback((menu: BarMenu) => setOpen((o) => (o?.menu === menu ? null : o)), []);

  const startReactionCloseTimeout = useCallback(() => {
    if (reactionCloseTimeoutRef.current) clearTimeout(reactionCloseTimeoutRef.current);
    const delay = reactionHasEnteredPopoverRef.current ? 1000 : 3000;
    reactionCloseTimeoutRef.current = setTimeout(() => {
      closeMenu('reaction');
    }, delay);
  }, [closeMenu]);

  const cancelReactionCloseTimeout = useCallback(() => {
    if (reactionCloseTimeoutRef.current) {
      clearTimeout(reactionCloseTimeoutRef.current);
      reactionCloseTimeoutRef.current = null;
    }
  }, []);

  /** Reaction popover hover-enter: cancel the pending close and shorten future grace. */
  const handleReactionPopoverEnter = useCallback(() => {
    cancelReactionCloseTimeout();
    reactionHasEnteredPopoverRef.current = true;
  }, [cancelReactionCloseTimeout]);

  const reactionOpen = open?.menu === 'reaction';
  useEffect(() => {
    if (reactionOpen) {
      reactionHasEnteredPopoverRef.current = false;
    } else {
      if (reactionCloseTimeoutRef.current) {
        clearTimeout(reactionCloseTimeoutRef.current);
        reactionCloseTimeoutRef.current = null;
      }
    }
  }, [reactionOpen]);

  useEffect(() => {
    return () => {
      if (reactionCloseTimeoutRef.current) clearTimeout(reactionCloseTimeoutRef.current);
    };
  }, []);

  return {
    open,
    toggleMenu,
    close,
    closeMenu,
    startReactionCloseTimeout,
    cancelReactionCloseTimeout,
    handleReactionPopoverEnter,
  };
}
