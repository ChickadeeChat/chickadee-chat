import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PANEL_MAX_WIDTH, PANEL_MIN_WIDTH } from '@chickadee/shared';
import {
  arrangePanels,
  computeDockBounds,
  computePanelLayout,
  orderPanels,
  panelOuterWidth,
  resolveBalanceDivider,
  resolveDockEdge,
  resolveRoomDivider,
  type PanelArrangement,
  type PanelId,
  type PanelLayout,
} from '../lib/sidePanels';
import { store } from '../lib/settings';
import { useSetting } from './useSetting';

export interface PanelLayoutArgs {
  inRoom: boolean;
  chatOpen: boolean;
  soundboardPanelOpen: boolean;
  compactMode: boolean;
}

export interface PanelLayoutState {
  /** Compact dock with side panels still visible (grid/stage/control-bar hidden). */
  showCompactPanels: boolean;
  chatPanelWidth: number;
  soundboardPanelWidth: number;
  sidebarWidthScale: number;
  panelOrder: readonly PanelId[];
  arrangement: PanelArrangement;
  /** The panel playing the room's elastic role in the dock, and the one inside it. */
  dockOutermost: PanelId | null;
  dockInner: PanelId | null;
  snapshotDivider: () => void;
  handleRoomDivider: (panel: PanelId, deltaPx: number, commit: boolean) => void;
  handleBalanceDivider: (deltaPx: number, commit: boolean) => void;
  handleSidebarResize: (scale: number, commit: boolean) => void;
}

/**
 * Side-panel and sidebar geometry: what the open panels cost in window width,
 * how a divider drag redistributes it, and the two IPC edges that keep the OS
 * window in step. Owns the three dragged widths, which are local state synced
 * from the store rather than `useSetting` writes — a drag must not persist on
 * every pointer frame.
 */
export function usePanelLayout(args: PanelLayoutArgs): PanelLayoutState {
  const { inRoom, chatOpen, soundboardPanelOpen, compactMode } = args;

  const [uiScale] = useSetting('uiScale');
  const [chatPosition] = useSetting('chatPosition');
  const [soundboardPosition] = useSetting('soundboardPosition');
  const [swapSidePanels] = useSetting('swapSidePanels');

  // Publish the shared width bounds so styles.css clamps against the same
  // numbers a divider drag does, rather than its own copy of them.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--panel-min-width', String(PANEL_MIN_WIDTH));
    root.style.setProperty('--panel-max-width', String(PANEL_MAX_WIDTH));
  }, []);

  const [storedChatPanelWidth] = useSetting('chatPanelWidth');
  const [chatPanelWidth, setChatPanelWidth] = useState(storedChatPanelWidth);
  useEffect(() => setChatPanelWidth(storedChatPanelWidth), [storedChatPanelWidth]);

  const [storedSoundboardPanelWidth] = useSetting('soundboardPanelWidth');
  const [soundboardPanelWidth, setSoundboardPanelWidth] = useState(storedSoundboardPanelWidth);
  useEffect(() => setSoundboardPanelWidth(storedSoundboardPanelWidth), [storedSoundboardPanelWidth]);

  // Dragged live, persisted only on release, so these keep local state rather
  // than writing through useSetting on every pointer frame. The sync effects let
  // external writes (like layout resets) reach them.
  const [storedSidebarWidthScale] = useSetting('sidebarWidthScale');
  const [sidebarWidthScale, setSidebarWidthScale] = useState(storedSidebarWidthScale);
  useEffect(() => setSidebarWidthScale(storedSidebarWidthScale), [storedSidebarWidthScale]);

  // What the open side panels (chat, soundboard) cost in window width, and how
  // many are open. ONE number drives both modes: main adds it to the dock width
  // in compact, and applies it as a delta to the window in full view. Fully
  // derived — no new persisted flag — so collapsing with a panel open, toggling
  // a panel while compact, and leaving the room all just fall out of it.
  const panelLayout: PanelLayout = useMemo(
    () =>
      computePanelLayout({
        inRoom,
        chatOpen,
        chatPanelWidth,
        soundboardOpen: soundboardPanelOpen,
        soundboardPanelWidth,
      }),
    [inRoom, chatOpen, chatPanelWidth, soundboardPanelOpen, soundboardPanelWidth],
  );
  const chatShown = inRoom && chatOpen;
  const soundboardShown = inRoom && soundboardPanelOpen;

  // Compact + panels: docked width, but the side panels stay visible (video
  // grid/stage/control-bar hidden).
  const showCompactPanels = compactMode && panelLayout.count > 0;

  const toWindowPx = useCallback((cssPx: number) => Math.round(cssPx * (uiScale || 1)), [uiScale]);

  // Every divider shifts width between the two things it sits between, and
  // nothing else moves. The room is the elastic column, so a room/panel drag only
  // changes the PANEL — the room absorbs it and the window is never involved. (An
  // earlier revision fed the panel width into the window's reserve, which made
  // dragging one of these move the window's OPPOSITE edge.)
  //
  // Snapshotted on pointerdown, so a drag is measured from where it started
  // rather than accumulating rounding, and the room's headroom is read once.
  const dividerStartRef = useRef({ chat: 0, soundboard: 0, roomWidth: 0 });
  const snapshotDivider = useCallback(() => {
    dividerStartRef.current = {
      chat: chatPanelWidth,
      soundboard: soundboardPanelWidth,
      // The room is whatever the window has left over. Derived rather than
      // measured: no DOM read, and it cannot disagree with what CSS will do.
      roomWidth: window.innerWidth - 280 * sidebarWidthScale - panelLayout.totalPx,
    };
  }, [chatPanelWidth, soundboardPanelWidth, sidebarWidthScale, panelLayout.totalPx]);

  const applyPanelWidth = useCallback((panel: PanelId, px: number, commit: boolean) => {
    if (panel === 'chat') {
      setChatPanelWidth(px);
      if (commit) store.setChatPanelWidth(px);
    } else {
      setSoundboardPanelWidth(px);
      if (commit) store.setSoundboardPanelWidth(px);
    }
  }, []);

  /** Divider between the ROOM and a panel: the panel grows inward and the room
   *  gives way. The window never moves. */
  const handleRoomDivider = useCallback(
    (panel: PanelId, deltaPx: number, commit: boolean) => {
      const start = dividerStartRef.current;
      applyPanelWidth(
        panel,
        resolveRoomDivider({
          startPanelWidth: panel === 'chat' ? start.chat : start.soundboard,
          deltaPx,
          roomWidth: start.roomWidth,
        }),
        commit,
      );
    },
    [applyPanelWidth],
  );

  /** Divider BETWEEN the two panels: shifts width from one to the other and
   *  conserves their total, so neither the room nor the window moves. */
  const balanceRolesRef = useRef<{ inner: PanelId; outer: PanelId } | null>(null);
  const handleBalanceDivider = useCallback(
    (deltaPx: number, commit: boolean) => {
      const roles = balanceRolesRef.current;
      if (!roles) return;
      const start = dividerStartRef.current;
      // deltaPx arrives oriented as "the OUTER panel grew" — the divider lives on
      // its inner edge — so the inner one (the left of the pair) gives that up.
      const next = resolveBalanceDivider({
        startLeftWidth: start[roles.inner],
        startRightWidth: start[roles.outer],
        deltaPx: -deltaPx,
      });
      applyPanelWidth(roles.inner, next.leftWidth, commit);
      applyPanelWidth(roles.outer, next.rightWidth, commit);
    },
    [applyPanelWidth],
  );

  // In full view EVERY panel divider takes from the room, so resizing one panel
  // never resizes the other — it just slides. The compact dock has no room to
  // pay, so there the seam between the two panels has to shift their balance
  // instead; that is the one place a drag moves two panels at once.
  // The two panels left-to-right whether open or not: the title-bar toggles
  // follow it, and a toggle is there for a closed panel too.
  const panelOrder = useMemo(
    () =>
      orderPanels({
        chatSide: chatPosition,
        soundboardSide: soundboardPosition,
        swapped: swapSidePanels,
      }),
    [chatPosition, soundboardPosition, swapSidePanels],
  );
  // Where the open panels sit, and in what order. `order` is DOM order, which
  // — the room being hidden — is also the compact dock's order.
  const arrangement = useMemo(
    () =>
      arrangePanels({
        chat: { open: chatShown, side: chatPosition },
        soundboard: { open: soundboardShown, side: soundboardPosition },
        swapped: swapSidePanels,
      }),
    [chatShown, chatPosition, soundboardShown, soundboardPosition, swapSidePanels],
  );
  // The panel playing the room's elastic role in the dock: the outermost one.
  const dockOutermost = arrangement.order[arrangement.order.length - 1] ?? null;
  const dockInner = arrangement.order.length > 1 ? arrangement.order[0]! : null;
  balanceRolesRef.current =
    compactMode && dockInner && dockOutermost ? { inner: dockInner, outer: dockOutermost } : null;

  // Unified sidebar width: drives the CSS var everywhere. In full view and
  // compact+chat it's a pure splitter (the sidebar/chat flex split absorbs the
  // change, window width untouched); in plain compact — where the sidebar IS
  // the whole window — it also drives the OS dock width via IPC. Persist on
  // commit only.
  const handleSidebarResize = useCallback(
    (scale: number, commit: boolean) => {
      const clamped = Math.max(1.0, Math.min(2.0, scale));
      setSidebarWidthScale(clamped);
      if (compactMode && !showCompactPanels) {
        window.chickadee?.windowControls?.setWindowWidth?.(Math.round(280 * clamped));
      }
      if (commit) store.setSidebarWidthScale(clamped);
    },
    [compactMode, showCompactPanels],
  );

  // The docked window can also be resized by dragging its OS edge — main pushes
  // the new width here so it lands in the same place an in-app divider drag
  // does. Deliberately does NOT call setWindowWidth back: the window is already
  // that wide, and pushing bounds mid-drag makes the OS resize loop stutter.
  // Same live-update/persist-on-settle split as handleSidebarResize's `commit`.
  // Read through a ref rather than a dep: the subscription is deliberately
  // mount-once, and re-subscribing would clear the pending commit timer below.
  const compactModeRef = useRef(compactMode);
  compactModeRef.current = compactMode;
  // What the dock is currently made of, so the push below can invert it without
  // a DOM read. Through a ref because the subscription is mount-once.
  const dockLayoutRef = useRef<{
    sidebar: number;
    outer: PanelId | null;
    innerWidth: number;
    uiScale: number;
  }>({ sidebar: 280, outer: null, innerWidth: 0, uiScale: 1 });
  dockLayoutRef.current = {
    sidebar: 280 * sidebarWidthScale,
    // The dock's edge resizes its OUTERMOST panel, so what the push has to
    // invert is "everything inside that one".
    outer: dockOutermost,
    innerWidth: dockInner
      ? panelOuterWidth(dockInner === 'chat' ? chatPanelWidth : soundboardPanelWidth)
      : 0,
    uiScale: uiScale || 1,
  };
  const dockWidthCommitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const unsubscribe = window.chickadee?.windowControls?.onCompactWidthChanged?.((px) => {
      // A width arriving while we're NOT docked isn't a dock width. Independent
      // of main's own guards on purpose: this is the side of the IPC that knows
      // what the width would be used for.
      if (!compactModeRef.current) return;
      const dock = dockLayoutRef.current;
      const cssWidth = px / dock.uiScale; // main speaks window px, CSS speaks CSS px
      if (dockWidthCommitRef.current) clearTimeout(dockWidthCommitRef.current);

      // With a panel docked alongside, the OUTERMOST panel is the elastic one —
      // the dock's edge resizes it, exactly as the window's edge resizes the room
      // in full view. Without one the sidebar IS the dock, so the edge resizes
      // that instead.
      if (dock.outer) {
        const outer = dock.outer;
        const width = resolveDockEdge({
          dockWidth: cssWidth,
          sidebarWidth: dock.sidebar,
          innerPanelsWidth: dock.innerWidth,
        });
        if (outer === 'chat') setChatPanelWidth(width);
        else setSoundboardPanelWidth(width);
        dockWidthCommitRef.current = setTimeout(() => {
          dockWidthCommitRef.current = null;
          if (outer === 'chat') store.setChatPanelWidth(width);
          else store.setSoundboardPanelWidth(width);
        }, 400);
        return;
      }

      const clamped = Math.max(1.0, Math.min(2.0, cssWidth / 280));
      setSidebarWidthScale(clamped);
      dockWidthCommitRef.current = setTimeout(() => {
        dockWidthCommitRef.current = null;
        store.setSidebarWidthScale(clamped);
      }, 400);
    });
    return () => {
      unsubscribe?.();
      if (dockWidthCommitRef.current) clearTimeout(dockWidthCommitRef.current);
    };
  }, []);

  // useLayoutEffect, not useEffect: firing in the same commit that toggles
  // .app--compact gives the OS resize a head start on the new layout. It narrows
  // the frame or two where the full-view layout paints at the still-narrow dock
  // width, but can't close it — main's setBounds is another process, async.
  // ONE channel, with the panel COUNT discriminating its two jobs: a changed
  // count means a panel opened or closed and the window must move by that
  // panel's width; an unchanged count means a divider moved, which is pure
  // bookkeeping and must NOT resize.
  useLayoutEffect(() => {
    const wc = window.chickadee?.windowControls;
    if (compactMode) {
      const sidebarWidth = 280 * sidebarWidthScale;
      // The dock is sized from its contents, and only the OUTERMOST panel is
      // elastic — so the range its edge may be dragged through depends on the
      // inner panels' ACTUAL widths, which is why the renderer computes it.
      const bounds = dockOutermost
        ? computeDockBounds({
            sidebarWidth,
            innerPanelsWidth: dockInner
              ? panelOuterWidth(dockInner === 'chat' ? chatPanelWidth : soundboardPanelWidth)
              : 0,
            outermostWidth: dockOutermost === 'chat' ? chatPanelWidth : soundboardPanelWidth,
          })
        : { width: sidebarWidth, min: sidebarWidth, max: sidebarWidth };
      wc?.setCompact?.(true, {
        width: toWindowPx(bounds.width),
        min: toWindowPx(bounds.min),
        max: toWindowPx(bounds.max),
        panelCount: panelLayout.count,
      });
      return;
    }
    // Order matters: leave compact first so main restores the full-view
    // constraints and the bare room width, then account for the panels.
    wc?.setCompact?.(false);
    wc?.setPanels?.(toWindowPx(panelLayout.totalPx), panelLayout.count);
  }, [
    compactMode,
    panelLayout.totalPx,
    panelLayout.count,
    sidebarWidthScale,
    toWindowPx,
    dockOutermost,
    dockInner,
    chatPanelWidth,
    soundboardPanelWidth,
  ]);

  return {
    showCompactPanels,
    chatPanelWidth,
    soundboardPanelWidth,
    sidebarWidthScale,
    panelOrder,
    arrangement,
    dockOutermost,
    dockInner,
    snapshotDivider,
    handleRoomDivider,
    handleBalanceDivider,
    handleSidebarResize,
  };
}
