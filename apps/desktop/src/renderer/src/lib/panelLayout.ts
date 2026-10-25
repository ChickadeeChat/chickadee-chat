import {
  DEFAULT_PANEL_LAYOUT,
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  clampSplitRatio,
  dockSidebarScale,
  plainDockWidth,
  sidebarCapFor,
  sidebarWidthFor,
  type PersistedSettings,
} from '@chickadee/shared';
import { applyDropAction, panelState, setActiveTab, setSplitRatio, unmergePanel, type BentoDropAction } from './bentoLayout';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { onSettingChange, readSetting, subscribeSetting, writeSetting, writeSettings } from './settings';
import {
  computeLayout,
  panelOuterWidth,
  resolveBalanceDivider,
  resolveDockEdge,
  resolveRoomDivider,
  resolveSidebarDrag,
  roomWidthFor,
  type LayoutInput,
  type PanelId,
  type PanelLayout,
} from './sidePanels';
import { readSpace } from './spaceRecord';

/**
 * The side panels' and the sidebar's layout, and every call the window gets
 * about it. Settings and the current room drive it, a drag holds what it has
 * changed here until release, and the panels' frames, the sidebar and the shell
 * read it by slice, so a drag re-renders the frame it moves and not the shell.
 */

type Draft = Partial<
  Pick<PersistedSettings, 'chatPanelWidth' | 'soundboardPanelWidth' | 'sidebarWidthScale' | 'sidebarMini' | 'panelLayout'>
>;

const WIDTH_KEY = { chat: 'chatPanelWidth', soundboard: 'soundboardPanelWidth' } as const;

const VISIBLE_KEY = { chat: 'chatVisible', soundboard: 'soundboardPanelVisible' } as const;

const INPUTS = [
  'chatVisible',
  'chatEnabled',
  'soundboardPanelVisible',
  'soundboardEnabled',
  'compactMode',
  'activeSpaceId',
  'spaces',
  'uiScale',
  'panelLayout',
  'sidebarSide',
  'chatPanelWidth',
  'soundboardPanelWidth',
  'sidebarWidthScale',
  'sidebarMini',
  'chatFontSize',
  'reactionsEnabled',
  'reactionsButtonEnabled',
] as const;

/** Settings a drag has changed but not yet saved. */
let draft: Draft = {};
/** CSS px the open overlay needs from the dock. */
let overlayWidth = 0;
/** The panel last brought forward; fronts the narrow window's transient tab group, which is never stored. */
let front: PanelId | null = null;
let layout = computeLayout(readInput());
/** The dock main was last told of; undefined until the first sync. */
let sentDock: string | undefined;
let sentOverlay = 0;
/** True while a width the window reported is being saved. */
let fromWindow = false;
/** A layout computed but not yet shown, waiting for the window to resize to it. */
let held: PanelLayout | null = null;
let heldTimer = 0;
const HOLD_MS = 200;
const listeners = new Set<() => void>();

function storedLayout(): PersistedSettings['panelLayout'] {
  return draft.panelLayout ?? readSetting('panelLayout');
}

function readInput(): LayoutInput {
  return {
    inRoom: readCurrentRoom() !== null,
    chatVisible: readSetting('chatVisible'),
    soundboardVisible: readSetting('soundboardPanelVisible'),
    chatEnabled: readSetting('chatEnabled'),
    soundboardEnabled: readSetting('soundboardEnabled'),
    compact: readSetting('compactMode'),
    hasSpace: readSpace(readSetting('activeSpaceId')) !== undefined,
    panelLayout: storedLayout(),
    mirrored: readSetting('sidebarSide') === 'right',
    chatWidth: draft.chatPanelWidth ?? readSetting('chatPanelWidth'),
    soundboardWidth: draft.soundboardPanelWidth ?? readSetting('soundboardPanelWidth'),
    sidebarScale: draft.sidebarWidthScale ?? readSetting('sidebarWidthScale'),
    sidebarMini: draft.sidebarMini ?? readSetting('sidebarMini'),
    reactButton: readSetting('reactionsEnabled') && readSetting('reactionsButtonEnabled'),
    windowWidth: window.innerWidth,
    chatFontSize: readSetting('chatFontSize'),
    front,
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const keep = <T>(prev: T, next: T): T => (same(prev, next) ? prev : next);

/** Reuses every part that did not change, so a slice reader re-renders only for its own. */
function share(prev: PanelLayout, next: PanelLayout): PanelLayout {
  if (same(prev, next)) return prev;
  return {
    ...next,
    available: keep(prev.available, next.available),
    columns: keep(prev.columns, next.columns),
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

function publishRoomFloor(): void {
  document.documentElement.style.setProperty('--room-min-width', String(layout.roomFloor));
}

function refresh(): void {
  const next = share(held ?? layout, computeLayout(readInput()));
  // A dock layout painted at the old window size stretches or squeezes its columns
  // until main has resized it; so main hears now and the DOM follows on the window's own resize.
  const holds = !fromWindow && layout.dock && next.dock && next.dock.width !== layout.dock.width;
  if (holds) {
    held = next;
    clearTimeout(heldTimer);
    // Main may clamp the width to what it already is, and then no resize comes.
    heldTimer = window.setTimeout(applyHeld, HOLD_MS);
  } else {
    apply(next);
  }
  syncWindow();
}

function apply(next: PanelLayout): void {
  held = null;
  clearTimeout(heldTimer);
  if (next === layout) return;
  const sidebarMoved = next.sidebarWidth !== layout.sidebarWidth;
  const floorMoved = next.roomFloor !== layout.roomFloor;
  layout = next;
  if (sidebarMoved) publishSidebarWidth();
  if (floorMoved) publishRoomFloor();
  for (const listener of listeners) listener();
}

function applyHeld(): void {
  if (held) apply(held);
}

function syncWindow(): void {
  const wc = window.chickadee?.windowControls;
  const d = (held ?? layout).dock;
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
  // The OUTERMOST column is the dock's elastic one, as the room is in full
  // view; with no panel docked the dock is the sidebar plus .app-body's padding.
  const owners = layout.columns.map((c) => c.owner);
  const outer = owners.pop();
  fromWindow = true;
  try {
    if (outer) {
      writeSetting(
        WIDTH_KEY[outer],
        resolveDockEdge({
          dockWidth: cssWidth,
          sidebarWidth: layout.sidebarWidth,
          innerPanelsWidth: owners.reduce((sum, id) => sum + panelOuterWidth(layout.frames[id].width), 0),
          floor: layout.frames[outer].floor,
        }),
      );
    } else {
      writeSetting('sidebarWidthScale', dockSidebarScale(cssWidth));
    }
  } finally {
    fromWindow = false;
  }
}

function onResize(): void {
  applyHeld();
  refresh();
}

/** Follows the layout's inputs and publishes it until the returned stop. */
export function startPanelLayout(): () => void {
  const root = document.documentElement.style;
  // styles/*.css clamp against the same numbers a divider drag does, not a copy of them.
  root.setProperty('--panel-max-width', String(PANEL_MAX_WIDTH));
  publishSidebarWidth();
  publishRoomFloor();
  // Resize steps run before the frame paints, so the held layout lands in the window's first frame at its new size.
  window.addEventListener('resize', onResize);
  const stops = [
    () => {
      window.removeEventListener('resize', onResize);
      clearTimeout(heldTimer);
    },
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

/** Runs a resize drag from its pointerdown; `move` returns the whole patch from the drag's start. A release after the handle unmounted still lands on the window, and a cancel drops the draft. */
function runDrag(e: React.PointerEvent<HTMLElement>, move: (dx: number, dy: number) => Draft): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const x0 = e.screenX;
  const y0 = e.screenY;
  e.currentTarget.setPointerCapture(e.pointerId);
  const onMove = (ev: PointerEvent): void => {
    draft = move(ev.screenX - x0, ev.screenY - y0);
    refresh();
  };
  const end = (save: boolean): void => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    const patch = draft;
    draft = {};
    if (save && Object.keys(patch).length > 0) writeSettings(patch);
    refresh();
  };
  const onUp = (): void => end(true);
  const onCancel = (): void => end(false);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
}

function roomWidth(): number {
  const panels = layout.columns.reduce((sum, c) => sum + panelOuterWidth(layout.frames[c.owner].width), 0);
  return roomWidthFor(window.innerWidth, layout.sidebarWidth, panels);
}

/** The widest a sidebar drag may reach: the window's cap in full view, and before the stage would drop below its floor and the grid squeeze the panels instead. */
function sidebarDragCap(): number {
  const windowCap = layout.dock ? Infinity : sidebarCapFor(window.innerWidth);
  const roomCap = layout.dock || layout.stageChat ? Infinity : layout.sidebarWidth + Math.max(0, roomWidth() - layout.roomFloor);
  return Math.min(windowCap, roomCap);
}

/** `panel`'s divider is dragged; measured from the widths at pointerdown so it cannot accumulate rounding. */
export function startDividerDrag(e: React.PointerEvent<HTMLElement>, panel: PanelId): void {
  const start = { chat: layout.frames.chat.width, soundboard: layout.frames.soundboard.width };
  const startRoomWidth = roomWidth();
  runDrag(e, (dx) => {
    // The divider is on the stage-facing edge, so the panel grows leftward, or rightward when mirrored.
    const deltaPx = readSetting('sidebarSide') === 'right' ? dx : -dx;
    const patch: Draft = {};
    if (!layout.dock) {
      // The room is the elastic column: only this panel changes.
      patch[WIDTH_KEY[panel]] = resolveRoomDivider({
        startPanelWidth: start[panel],
        deltaPx,
        roomWidth: startRoomWidth,
        roomFloor: layout.roomFloor,
        floor: layout.frames[panel].floor,
      });
    } else {
      // The dock has no room to pay, so its one divider shifts width between its
      // two columns. It lives on the outer one's inner edge, so a growing outer
      // column is the inner one (the left of the pair) giving that up.
      const [first, second] = layout.columns;
      if (!first || !second) return {};
      const inner = first.owner;
      const outer = second.owner;
      const next = resolveBalanceDivider({
        startLeftWidth: start[inner],
        startRightWidth: start[outer],
        deltaPx: -deltaPx,
        leftFloor: layout.frames[inner].floor,
        rightFloor: layout.frames[outer].floor,
      });
      patch[WIDTH_KEY[inner]] = next.leftWidth;
      patch[WIDTH_KEY[outer]] = next.rightWidth;
    }
    return patch;
  });
}

/** `dragged` was dropped on `target`'s zone; arranging is the only thing that writes the column list. */
export function dropPanel(dragged: PanelId, target: PanelId, action: BentoDropAction): void {
  writeSetting('panelLayout', applyDropAction(storedLayout(), dragged, target, action, readSetting('sidebarSide') === 'right'));
}

export function selectTab(index: number, tab: PanelId): void {
  writeSetting('panelLayout', setActiveTab(storedLayout(), index, tab));
}

export function isPanelShown(panel: PanelId): boolean {
  return panelState(layout.columns, panel) === 'shown';
}

/** Read from the live inputs, not the held layout: a key pressed right after a feature switch-off must write nothing. */
export function isPanelAvailable(panel: PanelId): boolean {
  return computeLayout(readInput()).available[panel];
}

/** Opens `panel` and brings it forward in its tab group, in one write. */
export function showPanel(panel: PanelId): void {
  if (!isPanelAvailable(panel)) return;
  front = panel;
  const cols = storedLayout();
  const patch: Partial<PersistedSettings> = { [VISIBLE_KEY[panel]]: true };
  const index = cols.findIndex((c) => c.type === 'tabs' && c.tabs.includes(panel) && c.active !== panel);
  if (index >= 0) patch.panelLayout = setActiveTab(cols, index, panel);
  writeSettings(patch);
}

/** Brings a tab of the transient group forward; the stored layout is untouched. */
export function frontPanel(panel: PanelId): void {
  front = panel;
  refresh();
}

/** Closes `panel` even when it is a background tab (togglePanel would front it instead). */
export function hidePanel(panel: PanelId): void {
  writeSetting(VISIBLE_KEY[panel], false);
}

export function togglePanel(panel: PanelId): void {
  if (!isPanelAvailable(panel)) return;
  // A panel behind another tab comes forward rather than closing.
  if (isPanelShown(panel)) hidePanel(panel);
  else showPanel(panel);
}

export function popOutPanel(panel: PanelId): void {
  writeSetting('panelLayout', unmergePanel(storedLayout(), panel, readSetting('sidebarSide') === 'right'));
}

/** `panel` joins `target` as its front tab, the pair keeping their screen order. */
export function mergePanel(panel: PanelId, target: PanelId): void {
  writeSetting('panelLayout', applyDropAction(storedLayout(), panel, target, 'tab-merge', readSetting('sidebarSide') === 'right'));
}

/** The split in stored column `index`, at `ratio` of `height` px, is dragged. */
export function startSplitDrag(e: React.PointerEvent<HTMLElement>, index: number, ratio: number, height: number): void {
  // Not storedLayout(): that reads the draft each move would build on.
  const base = readSetting('panelLayout');
  runDrag(e, (_dx, dy) => ({ panelLayout: setSplitRatio(base, index, clampSplitRatio(ratio + dy / height)) }));
}

/** The sidebar's edge is dragged. A drag that ends in the rail keeps the stored full width to return to. */
export function startSidebarDrag(e: React.PointerEvent<HTMLElement>): void {
  const start = layout.sidebarWidth;
  const cap = sidebarDragCap();
  // No rail without a Space: the Space picker is the whole sidebar there.
  const allowMini = readSpace(readSetting('activeSpaceId')) !== undefined;
  const sign = readSetting('sidebarSide') === 'right' ? -1 : 1;
  runDrag(e, (dx) => {
    const next = resolveSidebarDrag(start + sign * dx, cap, allowMini);
    // The plain dock's window is the sidebar plus .app-body's padding, so it follows the drag.
    if (!next.mini && layout.dock && !layout.compactPanels) {
      window.chickadee?.windowControls?.setWindowWidth?.(windowPx(plainDockWidth(sidebarWidthFor(next.scale, false))));
    }
    return next.mini ? { sidebarMini: true } : { sidebarMini: false, sidebarWidthScale: next.scale };
  });
}

export function toggleSidebarRail(): void {
  writeSetting('sidebarMini', !readSetting('sidebarMini'));
}

// Turning a panel off closes it rather than only hiding its toggle, which would strand it
// open with nothing to dismiss it. Fires on the change only: a bound panel key still opens
// the soundboard while just its button is hidden.
onSettingChange('chatEnabled', (on) => {
  if (!on && readSetting('chatVisible')) writeSetting('chatVisible', false);
});
const closeSoundboard = (on: boolean): void => {
  if (!on && readSetting('soundboardPanelVisible')) writeSetting('soundboardPanelVisible', false);
};
onSettingChange('soundboardEnabled', closeSoundboard);
onSettingChange('soundboardButtonEnabled', closeSoundboard);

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
    panelLayout: DEFAULT_PANEL_LAYOUT,
    sidebarSide: 'left',
    controlBarSide: 'bottom',
  });
}
