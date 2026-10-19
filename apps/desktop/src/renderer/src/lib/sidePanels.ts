/**
 * Geometry for the sidebar and the side panels (room chat, soundboard).
 *
 *   [ sidebar ][ room ][ column? ][ column? ]
 *
 * Columns come from the stored `panelLayout`, stage outward; a column is sized by
 * its first open panel (its owner), never below `panelFloor`, which every panel shares.
 *
 * One rule covers both modes: **a side panel is a fixed-width column, and the
 * elastic column pays for everything else.** A divider shifts width between the
 * two things it sits between; nothing else moves.
 *
 * - Full view: the room is elastic. Panels never grow with the window
 *   (`flex-grow: 0`), and opening one takes its width from the room; the window
 *   never moves. When the window is too narrow the room holds its floor (`roomFloorFor`) and
 *   the panels compress toward their floors instead, without touching their stored widths.
 *   Two columns that cannot fit at their floors become ONE transient tab group (compute-time,
 *   never stored); a lone column that still cannot fit splits the shortfall with the room.
 * - Compact dock: there is no room, so opening a panel widens the window by that
 *   panel's width, and the OUTERMOST panel is the elastic one that the dock's own
 *   edge resizes.
 *
 * Every function is pure and takes plain numbers: the layout module
 * (`panelLayout.ts`) and the CSS own the DOM. All values are CSS pixels; the
 * layout module converts at the IPC boundary, since `uiScale` is a
 * `setZoomFactor` and main works in window pixels.
 */

import {
  MIN_ROOM_WIDTH,
  PANEL_DEFAULT_WIDTH,
  PANEL_GUTTER_PX,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH_PER_TEXT_PX,
  SIDEBAR_BASE_WIDTH,
  SIDEBAR_MAX_SCALE,
  SIDEBAR_MINI_WIDTH,
  barWidthFor,
  plainDockWidth,
  sidebarCapFor,
  sidebarWidthFor,
  type PanelColumn,
  type PanelId,
} from '@chickadee/shared';
import { visibleColumns, type VisibleColumn } from './bentoLayout';

/** The bar spans the sidebar and the room, so a narrow sidebar leaves the room the rest of it. */
export function roomFloorFor(sidebarWidth: number, reactButton: boolean): number {
  return Math.max(MIN_ROOM_WIDTH, barNeedFor(sidebarWidth, reactButton));
}

/** What the control bar needs of the room beside this sidebar: 6 squares (profile, mic, deafen, input mode, video, Leave) plus React when shown; ControlBar.tsx is the list. */
const barNeedFor = (sidebarWidth: number, reactButton: boolean): number =>
  barWidthFor(reactButton ? 7 : 6) - sidebarWidth - PANEL_GUTTER_PX;

/** Every panel's floor, scaled with the chat text; `chatFontSize` comes from a setting, so it may be anything. */
export function panelFloor(chatFontSize: number): number {
  return PANEL_MIN_WIDTH_PER_TEXT_PX * (Number.isFinite(chatFontSize) && chatFontSize > 0 ? chatFontSize : 14);
}

export type SidebarDrag = { mini: true } | { mini: false; scale: number };

/**
 * Where a drag of the sidebar's edge to `width` lands. Below the midpoint
 * between the rail and the full floor it snaps to the rail, so no width in
 * between is ever shown; otherwise the full sidebar follows, from its floor up
 * to its own cap or `maxWidth` (the drag's cap in a small window), whichever is less.
 */
export function resolveSidebarDrag(width: number, maxWidth: number, allowMini: boolean): SidebarDrag {
  if (allowMini && width < (SIDEBAR_MINI_WIDTH + SIDEBAR_BASE_WIDTH) / 2) return { mini: true };
  const cap = Math.max(SIDEBAR_BASE_WIDTH, Math.min(SIDEBAR_BASE_WIDTH * SIDEBAR_MAX_SCALE, maxWidth));
  return { mini: false, scale: Math.max(SIDEBAR_BASE_WIDTH, Math.min(cap, width)) / SIDEBAR_BASE_WIDTH };
}

export function clampPanelWidth(px: number, floor: number): number {
  // A corrupt or missing value falls back to the DEFAULT, not the floor: an
  // unreadable setting means "we don't know", and answering that with the
  // narrowest panel allowed would silently shrink a panel nobody touched.
  if (!Number.isFinite(px)) return Math.max(floor, PANEL_DEFAULT_WIDTH);
  // Unrounded: above 100% UI Scale a whole CSS px cannot land on every window width, so a dock edge would round-trip 1px off.
  return Math.max(floor, Math.min(PANEL_MAX_WIDTH, px));
}

/** What a panel costs the window: its (already clamped) width plus its gutter. */
export function panelOuterWidth(px: number): number {
  return px + PANEL_GUTTER_PX;
}

/**
 * The stage's width in full view, derived rather than measured so it cannot
 * disagree with the grid: the window less the sidebar, the panels with their
 * gutters, and the body's two edge paddings plus the gap after the sidebar.
 */
export function roomWidthFor(windowWidth: number, sidebarWidth: number, panelsTotalPx: number): number {
  return windowWidth - sidebarWidth - panelsTotalPx - 3 * PANEL_GUTTER_PX;
}

/**
 * `panelsTotalPx` carries ONE gutter per panel, right in full view because a
 * panel's inner gap is paid for by whatever sits there: the grid gap beside the room, for
 * the first panel. The dock has no room, so it owes that extra gutter itself.
 * Forget it and the dock lands 8px short and squeezes the panels.
 */
export function dockWidthFor(sidebarWidth: number, panelsTotalPx: number): number {
  return sidebarWidth + panelsTotalPx + PANEL_GUTTER_PX;
}

export interface DockBounds {
  width: number;
  min: number;
  max: number;
}

/**
 * The range is derived from the ACTUAL panels, not a static "n panels at their
 * minimum": only the OUTERMOST panel is elastic, so a floor assuming every panel
 * could shrink lets the edge drag past what the inner ones need: the very
 * coupling this layout exists to remove.
 */
export function computeDockBounds(input: {
  sidebarWidth: number;
  /** Outer widths (gutter included) of the panels INSIDE the outermost one. */
  innerPanelsWidth: number;
  outermostWidth: number;
  outermostFloor: number;
}): DockBounds {
  const fixed = input.sidebarWidth + input.innerPanelsWidth;
  return {
    width: dockWidthFor(fixed, panelOuterWidth(input.outermostWidth)),
    min: dockWidthFor(fixed, panelOuterWidth(input.outermostFloor)),
    max: dockWidthFor(fixed, panelOuterWidth(PANEL_MAX_WIDTH)),
  };
}

export type { PanelId } from '@chickadee/shared';

export interface LayoutInput {
  inRoom: boolean;
  /** The remembered open state; whether it shows is `available` (the master enable wins over a remembered-open panel). */
  chatVisible: boolean;
  soundboardVisible: boolean;
  chatEnabled: boolean;
  soundboardEnabled: boolean;
  compact: boolean;
  /** Without an active Space the Space picker is the whole sidebar, so it is never the rail. */
  hasSpace: boolean;
  /** The stored column list, closed panels included. */
  panelLayout: PanelColumn[];
  /** The sidebar is on the right, so the transient tab group's tabs read in screen order. */
  mirrored: boolean;
  chatWidth: number;
  soundboardWidth: number;
  sidebarScale: number;
  sidebarMini: boolean;
  /** The control bar shows its React button, one more square the room beside the rail must leave room for. */
  reactButton: boolean;
  /** CSS px; caps the full-view sidebar. */
  windowWidth: number;
  chatFontSize: number;
  /** The panel last brought forward; fronts the transient tab group. */
  front: PanelId | null;
}

/** What a side panel's frame draws. */
export interface PanelFrame {
  width: number;
  /** The panel floor: the least a drag or the dock range may reach, and what stored widths clamp to. */
  floor: number;
  /** The CSS min-width: the floor, less this column's share of the squeeze split. */
  min: number;
  /** The dock's outermost panel, or lounge chat, which plays the room's elastic role. */
  fill: boolean;
  /** Whether a divider sits on the stage-facing (left) edge. */
  divider: boolean;
}

export interface PanelLayout {
  /** Whether a panel may open at all: chat needs a Space and its enable, the soundboard a room and its enable. */
  available: Record<PanelId, boolean>;
  /** Open columns from the stage outward. */
  columns: VisibleColumn[];
  /** Two columns fit beside the stage at their floors; when not, a popped-out tab would only merge back. */
  twoColumnsFit: boolean;
  /** Outside a room in full view, the panel region takes the stage's place instead of docking beside it. */
  stageChat: boolean;
  /** The dock with a side panel beside the sidebar. */
  compactPanels: boolean;
  /** The sidebar shows as the mini rail. */
  rail: boolean;
  sidebarWidth: number;
  /** The narrowest the room may get beside this sidebar. */
  roomFloor: number;
  /** By panel; a column's frame is its owner's. */
  frames: Record<PanelId, PanelFrame>;
  /** Null in full view, which tells main nothing about panels. */
  dock: (DockBounds & { panelCount: number }) | null;
}

export function computeLayout(input: LayoutInput): PanelLayout {
  const available = { chat: input.hasSpace && input.chatEnabled, soundboard: input.inRoom && input.soundboardEnabled };
  const chatOpen = available.chat && input.chatVisible;
  const stageChat = !input.inRoom && !input.compact && chatOpen;
  let columns = visibleColumns(input.panelLayout, { chat: chatOpen, soundboard: available.soundboard && input.soundboardVisible });
  const compactPanels = input.compact && columns.length > 0;
  // The plain dock is the sidebar alone, so only a column beside something can be the rail.
  const rail = input.sidebarMini && input.hasSpace && (!input.compact || compactPanels);
  const stored = sidebarWidthFor(input.sidebarScale, rail);
  // The dock window follows the sidebar, so only full view caps it; the stored scale is never written by the cap.
  const sidebarWidth = rail || input.compact ? stored : Math.min(stored, sidebarCapFor(input.windowWidth));
  const roomFloor = roomFloorFor(sidebarWidth, input.reactButton);
  const floor = panelFloor(input.chatFontSize);
  const fits = (count: number): number => roomWidthFor(input.windowWidth, sidebarWidth, count * (floor + PANEL_GUTTER_PX));
  const beside = !input.compact && !stageChat;
  const twoColumnsFit = !beside || fits(2) >= roomFloor;
  if (columns.length === 2 && !twoColumnsFit) {
    const owner = columns[0].owner;
    const tabs = input.mirrored ? [columns[1].owner, owner] : [owner, columns[1].owner];
    columns = [{ type: 'tabs', auto: true, tabs, active: input.front && tabs.includes(input.front) ? input.front : owner, index: -1, owner }];
  }
  const width: Record<PanelId, number> = {
    chat: clampPanelWidth(input.chatWidth, floor),
    soundboard: clampPanelWidth(input.soundboardWidth, floor),
  };
  const min: Record<PanelId, number> = { chat: floor, soundboard: floor };
  let roomGive = 0;
  if (beside && columns.length === 1) {
    // Equal halves with the stage, but the stage never below what the control bar spanning sidebar and stage needs.
    const short = roomFloor - fits(1);
    if (short > 0) {
      roomGive = Math.max(0, Math.min(short / 2, roomFloor - barNeedFor(sidebarWidth, input.reactButton)));
      min[columns[0].owner] -= short - roomGive;
    }
  }
  const outer = columns[columns.length - 1]?.owner;
  const owners = new Set(columns.map((c) => c.owner));
  // In full view a divider faces the ROOM, which pays for the drag; outside a room
  // there is none. The dock has no room: its one divider is the seam between the
  // two columns, owned by the outermost.
  const divider = (id: PanelId): boolean => {
    if (!owners.has(id)) return false;
    return input.compact ? columns.length > 1 && id === outer : !stageChat;
  };
  const frame = (id: PanelId): PanelFrame => ({
    width: width[id],
    floor,
    min: min[id],
    fill: input.compact ? id === outer : stageChat && id === 'chat',
    divider: divider(id),
  });
  let dock: PanelLayout['dock'] = null;
  if (input.compact) {
    dock = outer
      ? {
          ...computeDockBounds({
            sidebarWidth,
            innerPanelsWidth: columns.slice(0, -1).reduce((sum, c) => sum + panelOuterWidth(width[c.owner]), 0),
            outermostWidth: width[outer],
            outermostFloor: floor,
          }),
          panelCount: columns.length,
        }
      : { width: plainDockWidth(sidebarWidth), min: plainDockWidth(sidebarWidth), max: plainDockWidth(sidebarWidth), panelCount: 0 };
  }
  return { available, columns, twoColumnsFit, stageChat, compactPanels, rail, sidebarWidth, roomFloor: roomFloor - roomGive, frames: { chat: frame('chat'), soundboard: frame('soundboard') }, dock };
}

/**
 * A drag on the divider between the elastic ROOM and a panel. Only the panel's
 * width changes: the room is the flex column, so it absorbs the difference on
 * its own and the window never moves.
 *
 * `deltaPx` is already oriented so positive grows the panel. `roomWidth` is the
 * room's width when the drag STARTED, which is what bounds how far the panel can
 * grow before the room would be squeezed past its floor.
 */
export function resolveRoomDivider(input: {
  startPanelWidth: number;
  deltaPx: number;
  roomWidth: number;
  roomFloor: number;
  floor: number;
}): number {
  const start = clampPanelWidth(input.startPanelWidth, input.floor);
  const headroom = Math.max(0, input.roomWidth - input.roomFloor);
  return clampPanelWidth(Math.min(start + input.deltaPx, start + headroom), input.floor);
}

/**
 * A drag on the divider BETWEEN two adjacent panels: it shifts width from one to
 * the other and CONSERVES their total, so neither the room nor the window moves.
 *
 * `deltaPx` positive grows the LEFT panel. Both sides are clamped together:
 * whichever limit is reached first stops the drag, because a one-sided clamp
 * would change the pair's total and make the room jump.
 */
export function resolveBalanceDivider(input: {
  startLeftWidth: number;
  startRightWidth: number;
  deltaPx: number;
  leftFloor: number;
  rightFloor: number;
}): { leftWidth: number; rightWidth: number } {
  const left = clampPanelWidth(input.startLeftWidth, input.leftFloor);
  const right = clampPanelWidth(input.startRightWidth, input.rightFloor);
  const maxGrow = Math.min(PANEL_MAX_WIDTH - left, right - input.rightFloor);
  const maxShrink = Math.min(left - input.leftFloor, PANEL_MAX_WIDTH - right);
  const applied = Math.round(Math.max(-maxShrink, Math.min(maxGrow, input.deltaPx)));
  return { leftWidth: left + applied, rightWidth: right - applied };
}

/**
 * The compact dock's own edge was dragged. There is no room to absorb it, so the
 * OUTERMOST panel is the elastic one and takes the whole change; every other
 * column keeps its width.
 *
 * Returns the outermost panel's new width. The dock is `sidebar + panels`, so
 * inverting that is exact, no DOM measurement, and nothing to drift.
 */
export function resolveDockEdge(input: {
  dockWidth: number;
  sidebarWidth: number;
  /** Outer widths (gutter included) of the panels INSIDE the outermost one. */
  innerPanelsWidth: number;
  floor: number;
}): number {
  // The exact inverse of dockWidthFor: two gutters come off; the outermost
  // panel's own, and the one the dock owes for its first panel's inner edge.
  return clampPanelWidth(
    input.dockWidth - input.sidebarWidth - input.innerPanelsWidth - 2 * PANEL_GUTTER_PX,
    input.floor,
  );
}
