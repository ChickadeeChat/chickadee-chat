import { MIN_ROOM_WIDTH, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH, type PersistedSettings } from '@chickadee/shared';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { readSetting, subscribeSetting, writeSetting, writeSettings } from './settings';
import {
  PANEL_DEFAULT_WIDTH,
  SIDEBAR_BASE_WIDTH,
  computeLayout,
  panelOuterWidth,
  resolveBalanceDivider,
  resolveDockEdge,
  resolveRoomDivider,
  sidebarWidthFor,
  type LayoutInput,
  type PanelId,
  type PanelLayout,
  type SidebarDrag,
} from './sidePanels';
import { readSpace } from './spaceRecord';

/**
 * The side panels' and the sidebar's layout, and every call the window gets
 * about it. Settings and the current room drive it, a drag holds what it has
 * changed here until release, and the panels' frames, the sidebar and the shell
 * read it by slice, so a drag re-renders the frame it moves and not the shell.
 */

type Draft = Partial<Pick<PersistedSettings, 'chatPanelWidth' | 'soundboardPanelWidth' | 'sidebarWidthScale' | 'sidebarMini'>>;

const WIDTH_KEY = { chat: 'chatPanelWidth', soundboard: 'soundboardPanelWidth' } as const;

const INPUTS = [
  'chatVisible',
  'chatEnabled',
  'soundboardPanelVisible',
  'compactMode',
  'activeSpaceId',
  'spaces',
  'uiScale',
  'chatPosition',
  'soundboardPosition',
  'swapSidePanels',
  'chatPanelWidth',
  'soundboardPanelWidth',
  'sidebarWidthScale',
  'sidebarMini',
] as const;

/** Settings a drag has changed but not yet saved. */
let draft: Draft = {};
let dragStart = { chat: 0, soundboard: 0, roomWidth: 0 };
/** CSS px the open overlay needs from the dock. */
let overlayWidth = 0;
let layout = computeLayout(readInput());
/** The dock main was last told of; undefined until the first sync. */
let sentDock: string | undefined;
let sentOverlay = 0;
/** True while a width the window reported is being saved. */
let fromWindow = false;
const listeners = new Set<() => void>();

function readInput(): LayoutInput {
  return {
    inRoom: readCurrentRoom() !== null,
    // Chat off wins over a remembered-open panel.
    chatOpen: readSetting('chatVisible') && readSetting('chatEnabled'),
    soundboardOpen: readSetting('soundboardPanelVisible'),
    compact: readSetting('compactMode'),
    hasSpace: readSpace(readSetting('activeSpaceId')) !== undefined,
    chatSide: readSetting('chatPosition'),
    soundboardSide: readSetting('soundboardPosition'),
    swapped: readSetting('swapSidePanels'),
    chatWidth: draft.chatPanelWidth ?? readSetting('chatPanelWidth'),
    soundboardWidth: draft.soundboardPanelWidth ?? readSetting('soundboardPanelWidth'),
    sidebarScale: draft.sidebarWidthScale ?? readSetting('sidebarWidthScale'),
    sidebarMini: draft.sidebarMini ?? readSetting('sidebarMini'),
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const keep = <T>(prev: T, next: T): T => (same(prev, next) ? prev : next);

/** Reuses every part that did not change, so a slice reader re-renders only for its own. */
function share(prev: PanelLayout, next: PanelLayout): PanelLayout {
  if (same(prev, next)) return prev;
  return {
    ...next,
    arrangement: keep(prev.arrangement, next.arrangement),
    order: keep(prev.order, next.order),
    frames: { chat: keep(prev.frames.chat, next.frames.chat), soundboard: keep(prev.frames.soundboard, next.frames.soundboard) },
    dock: keep(prev.dock, next.dock),
  };
}

function windowPx(cssPx: number): number {
  return Math.round(cssPx * (readSetting('uiScale') || 1));
}

function publishSidebarWidth(): void {
  document.documentElement.style.setProperty('--sidebar-width', `${layout.sidebarWidth}px`);
}

function refresh(): void {
  const next = share(layout, computeLayout(readInput()));
  if (next !== layout) {
    const sidebarMoved = next.sidebarWidth !== layout.sidebarWidth;
    layout = next;
    if (sidebarMoved) publishSidebarWidth();
    for (const listener of listeners) listener();
  }
  syncWindow();
}

function syncWindow(): void {
  const wc = window.chickadee?.windowControls;
  const d = layout.dock;
  const dock = d && { width: windowPx(d.width), min: windowPx(d.min), max: windowPx(d.max), panelCount: d.panelCount };
  const key = JSON.stringify(dock);
  if (key !== sentDock) {
    sentDock = key;
    // Main already has a width the window reported: sending it back would
    // re-apply bounds mid-drag, and a late one snaps the window back a step.
    if (!fromWindow) {
      if (dock) wc?.setCompact?.(true, dock);
      else wc?.setCompact?.(false);
    }
  }
  const overlay = d ? windowPx(overlayWidth) : 0;
  if (overlay !== sentOverlay) {
    sentOverlay = overlay;
    wc?.setOverlayExpand?.(overlay);
  }
}

/** The docked window's OS edge was dragged to `px` window pixels. */
function onWindowWidth(px: number): void {
  // A width arriving outside the dock isn't a dock width, whatever main sent it for.
  if (!layout.dock) return;
  const cssWidth = px / (readSetting('uiScale') || 1);
  const [first, second] = layout.arrangement.order;
  // The OUTERMOST panel is the dock's elastic column, as the room is in full
  // view; with no panel docked the sidebar is the whole dock.
  const outer = second ?? first;
  const inner = second ? first : undefined;
  fromWindow = true;
  try {
    if (outer) {
      writeSetting(
        WIDTH_KEY[outer],
        resolveDockEdge({
          dockWidth: cssWidth,
          sidebarWidth: layout.sidebarWidth,
          innerPanelsWidth: inner ? panelOuterWidth(layout.frames[inner].width) : 0,
        }),
      );
    } else {
      writeSetting('sidebarWidthScale', Math.max(1, Math.min(2, cssWidth / SIDEBAR_BASE_WIDTH)));
    }
  } finally {
    fromWindow = false;
  }
}

function drag(patch: Draft, commit: boolean): void {
  if (commit) {
    writeSettings(patch);
    draft = {};
  } else {
    draft = { ...draft, ...patch };
  }
  refresh();
}

/** Follows the layout's inputs and publishes it until the returned stop. */
export function startPanelLayout(): () => void {
  const root = document.documentElement.style;
  // styles.css clamps against the same numbers a divider drag does, not a copy of them.
  root.setProperty('--panel-min-width', String(PANEL_MIN_WIDTH));
  root.setProperty('--panel-max-width', String(PANEL_MAX_WIDTH));
  root.setProperty('--room-min-width', String(MIN_ROOM_WIDTH));
  publishSidebarWidth();
  const stops = [
    ...INPUTS.map((key) => subscribeSetting(key, refresh)),
    subscribeCurrentRoom(refresh),
    window.chickadee?.windowControls?.onCompactWidthChanged?.(onWindowWidth),
  ];
  sentDock = undefined;
  refresh();
  return () => {
    for (const stop of stops) stop?.();
  };
}

export function readPanelLayout(): PanelLayout {
  return layout;
}

export function subscribePanelLayout(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Snapshots what a divider drag is measured from, so it cannot accumulate rounding. */
export function beginDividerDrag(): void {
  const panels = layout.arrangement.order.reduce((sum, id) => sum + panelOuterWidth(layout.frames[id].width), 0);
  // The room is whatever the window has left over: derived rather than measured,
  // so it cannot disagree with what CSS will do.
  dragStart = { chat: layout.frames.chat.width, soundboard: layout.frames.soundboard.width, roomWidth: window.innerWidth - layout.sidebarWidth - panels };
}

/** `panel`'s divider moved `deltaPx` since the drag began, positive when that panel grew; `commit` on release. */
export function dragDivider(panel: PanelId, deltaPx: number, commit: boolean): void {
  const patch: Draft = {};
  if (!layout.dock) {
    // The room is the elastic column: only this panel changes.
    patch[WIDTH_KEY[panel]] = resolveRoomDivider({
      startPanelWidth: dragStart[panel],
      deltaPx,
      roomWidth: dragStart.roomWidth,
    });
  } else {
    // The dock has no room to pay, so its one divider shifts width between its
    // two panels. It lives on the outer one's inner edge, so a growing outer
    // panel is the inner one (the left of the pair) giving that up.
    const [inner, outer] = layout.arrangement.order;
    if (!inner || !outer) return;
    const next = resolveBalanceDivider({
      startLeftWidth: dragStart[inner],
      startRightWidth: dragStart[outer],
      deltaPx: -deltaPx,
    });
    patch[WIDTH_KEY[inner]] = next.leftWidth;
    patch[WIDTH_KEY[outer]] = next.rightWidth;
  }
  drag(patch, commit);
}

/** The sidebar's edge moved; `commit` on release. A drag that ends in the rail keeps the stored full width to return to. */
export function dragSidebar(next: SidebarDrag, commit: boolean): void {
  // The plain dock IS the sidebar, so the window follows the drag.
  if (!next.mini && layout.dock && !layout.compactPanels) {
    window.chickadee?.windowControls?.setWindowWidth?.(windowPx(sidebarWidthFor(next.scale, false)));
  }
  drag(next.mini ? { sidebarMini: true } : { sidebarMini: false, sidebarWidthScale: next.scale }, commit);
}

export function toggleSidebarRail(): void {
  writeSetting('sidebarMini', !readSetting('sidebarMini'));
}

/** CSS px the open overlay needs; while docked, the window widens to fit it. */
export function setOverlayWidth(cssPx: number): void {
  overlayWidth = cssPx;
  syncWindow();
}

/** Reset layout & sizes. Main recentres first, then hears of the dock these defaults make. */
export function resetLayout(): void {
  window.chickadee?.windowControls?.resetPosition?.();
  draft = {};
  writeSettings({
    sidebarWidthScale: 1,
    sidebarMini: false,
    chatPanelWidth: PANEL_DEFAULT_WIDTH,
    soundboardPanelWidth: PANEL_DEFAULT_WIDTH,
  });
}
