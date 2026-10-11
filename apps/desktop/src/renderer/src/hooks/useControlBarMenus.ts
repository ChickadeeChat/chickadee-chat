import { useCallback, useEffect, useRef, useState } from 'react';

export type BarMenu = 'input' | 'output' | 'inputMode' | 'video' | 'reaction';

/** One popover at a time: opening a menu replaces whichever was open. */
export function useControlBarMenus(inRoom: boolean) {
  const [open, setOpen] = useState<{ menu: BarMenu; anchor: DOMRect } | null>(null);

  // Entering or leaving a room moves the bar's anchors (the stage group comes and goes), so an open menu would point at nothing.
  const wasInRoom = useRef(inRoom);
  useEffect(() => {
    if (wasInRoom.current !== inRoom) setOpen(null);
    wasInRoom.current = inRoom;
  }, [inRoom]);

  const menuOpen = open !== null;
  useEffect(() => {
    if (!menuOpen) return;
    // Bubble phase: the reaction search box stops its own Escape, which closes only the search.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const reactionCloseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reactionHasEnteredPopoverRef = useRef(false);

  const openMenu = useCallback((menu: BarMenu, anchor: DOMRect) => setOpen({ menu, anchor }), []);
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
    openMenu,
    close,
    closeMenu,
    startReactionCloseTimeout,
    cancelReactionCloseTimeout,
    handleReactionPopoverEnter,
  };
}

export type ControlBarMenus = ReturnType<typeof useControlBarMenus>;
