import { BrowserWindow, ipcMain, screen } from 'electron';
import { getSettings, saveSettings } from './settings';
import {
  COMPACT_MAX_WIDTH,
  COMPACT_MIN_HEIGHT,
  COMPACT_MIN_WIDTH,
  COMPACT_WIDTH,
  DEFAULT_FULL_WIDTH,
  DEFAULT_HEIGHT,
  NORMAL_MIN_HEIGHT,
  NORMAL_MIN_WIDTH,
  clampCompactWidth,
  compactWidthBounds,
  displaySignature,
  fullViewMinWidth,
  pickWorkArea,
  planPanelResize,
  rememberLayout,
  resolveStartupBounds,
  selectLayout,
} from './windowSize';

/**
 * Everything the OS window's geometry depends on: the compact/full mode flags,
 * the persisted-bounds bookkeeping, the renderer-driven width IPC, and the
 * listeners that keep them in step. It lives in one module because all of it
 * reads and writes the same mutable mode state — splitting bounds from controls
 * would mean one half exporting setters for the other half's variables.
 */
// Tracked here so the resize handler and createWindow()'s initial sizing branch
// agree on the current state.
let isCompact = false;
// Only WIDTH is per-mode: height stays continuous across compact<->full by
// design. Seeded from the persisted bounds in createWindow(), so a relaunch
// straight into compact can still expand back to the remembered width.
let savedFullWidth: number | null = null;
let wasMaximized = false;
// A modal needs more width than the dock strip provides, so the docked window
// widens WITHOUT leaving compact mode — compactMode never flips, so the docked
// layout and detached video stay put and the exact dock width is restored.
let overlayExpanded = false;
let savedCompactWidth: number | null = null;
// Guards the setWindowWidth -> 'resize' -> push -> setWindowWidth feedback loop:
// an echo of a width we just sent is dropped instead of bouncing back.
let lastPushedCompactWidth: number | null = null;
// Panels are FIXED-WIDTH columns and the room is elastic, so `window - total` is
// reliably the ROOM width — which is what gets persisted.
//
// The COUNT is the discriminator: a change means a panel opened or closed and the
// window must move; the total changing alone means a divider moved, which is
// bookkeeping only.
let panelsTotalWidth = 0;
let requestedPanelCount = 0;
// Compared on every setCompact so a divider drag while docked re-applies (the
// dock follows its contents), which a mode-flag comparison alone would miss.
let lastDockWidth = 0;
// Held so the will-resize clamp and the width IPC agree with the constraints
// setCompact applied — with panels docked these come from the renderer, so a
// static recompute would disagree with the window's own min/max.
let dockMinWidth = COMPACT_MIN_WIDTH;
let dockMaxWidth = COMPACT_MAX_WIDTH;

/** Clamp a dock width to the range currently in force. */
function clampDockWidth(px: number): number {
  return Math.max(dockMinWidth, Math.min(dockMaxWidth, Math.round(px)));
}
// setBounds/maximize/the size-constraint calls all emit 'resize' SYNCHRONOUSLY on
// Windows, and every intermediate width they report is a transition artifact,
// never a user drag. Belt-and-braces with the mode flags being set before those
// calls: the flag order alone is an easy-to-reintroduce silent dependency.
let modeTransition = false;

// 'resize'/'move' fire continuously during a drag and saveSettings() is a
// synchronous writeFileSync, so saves are debounced; captureBounds() stays
// directly callable to flush on close.
let saveBoundsTimer: NodeJS.Timeout | null = null;

/** Displays in the shape displaySignature()/resolveStartupBounds() want. Only
 *  usable after app.whenReady(). */
function currentDisplays(): { workArea: Electron.Rectangle; scaleFactor: number }[] {
  return screen.getAllDisplays().map((d) => ({ workArea: d.workArea, scaleFactor: d.scaleFactor }));
}

function captureBounds(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isMinimized()) return; // a minimized rect isn't a real position
  if (!getSettings().rememberWindowBounds) return;
  // getNormalBounds() is the un-maximized rect even while maximized, so the
  // restore size is never overwritten with the maximized one.
  const n = win.getNormalBounds();
  const prev = getSettings().windowBounds;
  const layout = {
    maximized: win.isMaximized(),
    bounds: {
      x: n.x,
      y: n.y,
      height: n.height,
      // Full view only: the dock width lives in sidebarWidthScale. What is
      // recorded is the ROOM width — persisting the combined width would compound
      // it on every launch as the panels re-add their own space.
      width:
        isCompact || overlayExpanded
          ? (prev?.width ?? DEFAULT_FULL_WIDTH)
          : Math.max(NORMAL_MIN_WIDTH, n.width - panelsTotalWidth),
    },
  };
  // Written twice on purpose: keyed by the CURRENT arrangement (re-read here, not
  // cached from launch — a monitor can appear mid-session), and as the flat
  // most-recent pair an unseen arrangement falls back to.
  saveSettings({
    windowBounds: layout.bounds,
    windowMaximized: layout.maximized,
    windowLayouts: rememberLayout(
      getSettings().windowLayouts,
      displaySignature(currentDisplays()),
      layout,
    ),
  });
}

function scheduleBoundsSave(win: BrowserWindow): void {
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    captureBounds(win);
  }, 500);
}

function flushBoundsSave(win: BrowserWindow): void {
  if (saveBoundsTimer) {
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = null;
  }
  captureBounds(win);
}

/** modeTransition suppresses the dock-width push: the intermediate widths a setBounds produces are ours, not a user drag. */
function applyPanelDelta(win: BrowserWindow, deltaPx: number, panelCount: number): void {
  if (win.isDestroyed() || isCompact || overlayExpanded) return;
  const minWidth = fullViewMinWidth(panelCount);
  if (win.isMaximized() || win.isFullScreen()) {
    // No normal bounds to grow into; just record the constraint.
    win.setMinimumSize(minWidth, NORMAL_MIN_HEIGHT);
    return;
  }
  const current = win.getBounds();
  const plan = planPanelResize(
    current,
    pickWorkArea(
      current,
      currentDisplays().map((d) => d.workArea),
    ),
    deltaPx,
    minWidth,
  );
  modeTransition = true;
  try {
    if (plan.bounds.width !== current.width || plan.bounds.x !== current.x) {
      win.setBounds(plan.bounds);
    }
    // Raised AFTER the width, never before: setMinimumSize immediately snaps a
    // narrower window up to it, and that jump belongs to nobody's bookkeeping —
    // raising it first counted the panels twice and drifted the persisted ROOM
    // width upward on every compact round-trip.
    win.setMinimumSize(minWidth, NORMAL_MIN_HEIGHT);
  } finally {
    modeTransition = false;
  }
}

export function registerWindowControls(): void {
  ipcMain.on('chickadee:window-minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
  ipcMain.on('chickadee:window-maximize-toggle', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on('chickadee:window-close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());
  ipcMain.on(
    'chickadee:window-set-compact',
    (e, compact: boolean, dock?: { width: number; min: number; max: number; panelCount: number }) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (!win) return;
      const count = compact ? Math.max(0, Math.round(dock?.panelCount ?? 0) || 0) : 0;
      // Re-apply whenever the DOCK ITSELF changed, not just on a mode flip: while
      // docked, a divider drag resizes a panel and the dock must follow (the dock
      // has no room to absorb it). The count alone would not catch that.
      const dockWidth = compact ? Math.round(dock?.width ?? COMPACT_WIDTH) : 0;
      if (compact === isCompact && (!compact || dockWidth === lastDockWidth)) return;
      lastDockWidth = dockWidth;
      // A real compact enter/exit supersedes any overlay expansion — drop its saved
      // state so it can't strand the width cap or restore a stale dock width.
      overlayExpanded = false;
      savedCompactWidth = null;
      // try/finally, not a plain pair of assignments: a throw here (destroyed
      // window mid-transition) would otherwise strand the flag and permanently
      // kill dock edge-drag width sync for the rest of the session.
      modeTransition = true;
      try {
        if (compact) {
          if (!isCompact) {
            wasMaximized = win.isMaximized();
            if (wasMaximized) win.unmaximize();
            // The ROOM width, not the whole window, or expanding and re-adding
            // the panels counts them twice on every collapse/expand.
            savedFullWidth = Math.max(
              NORMAL_MIN_WIDTH,
              win.getBounds().width - panelsTotalWidth,
            );
          }
          isCompact = true;
          // Leaving the dock restores the bare room width, so the ledger starts
          // from zero and the first full-view pass re-adds every panel.
          panelsTotalWidth = 0;
          requestedPanelCount = 0;
          // The renderer supplies the range, because only it knows the individual
          // widths: only the OUTERMOST panel is elastic, so the floor depends on
          // what the inner ones actually are. A static per-count budget let the
          // edge drag past it and squeeze them.
          const fallback = compactWidthBounds(count);
          const minWidth = count > 0 && dock ? Math.round(dock.min) : fallback.min;
          const maxWidth = count > 0 && dock ? Math.round(dock.max) : fallback.max;
          // Arm the echo guard BEFORE the size-constraint calls, not just before
          // setBounds: capping the maximum width below the window's current width
          // can itself resize it, and that intermediate width must not be pushed.
          dockMinWidth = minWidth;
          dockMaxWidth = maxWidth;
          const width = clampDockWidth(dockWidth);
          lastPushedCompactWidth = width; // renderer-driven; don't echo it back
          // Do NOT call setResizable() here: on Windows it silently resets the
          // min/max size, leaving OS-edge drag unconstrained (infinite horizontal
          // stretch). The window is resizable from the constructor already.
          win.setMaximizable(false);
          win.setMinimumSize(minWidth, COMPACT_MIN_HEIGHT);
          win.setMaximumSize(maxWidth, 0);
          const bounds = win.getBounds();
          win.setBounds({
            x: bounds.x,
            y: bounds.y,
            width,
            height: bounds.height, // keep current height — continuous across the transition
          });
        } else {
          // Leave compact FIRST, before touching the window: setBounds/maximize
          // below emit 'resize' synchronously, and every listener reading these
          // flags would otherwise take the new FULL-view width for a dock width —
          // which the renderer maps into sidebarWidthScale, snapping the sidebar to
          // its 2.0 cap and persisting it, on every single expand.
          isCompact = false;
          lastDockWidth = 0;
          dockMinWidth = COMPACT_MIN_WIDTH;
          dockMaxWidth = COMPACT_MAX_WIDTH;
          lastPushedCompactWidth = null; // no dock width is in flight any more
          // No setResizable here either — see above; it would reset min/max.
          win.setMaximizable(true);
          win.setMaximumSize(0, 0);
          // The BARE minimum, not the panel-aware one: the width restored below is
          // the ROOM width, legitimately narrower than a two-panel minimum.
          // applyPanelDelta() re-raises it in step with the width it applies.
          win.setMinimumSize(NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT);
          const bounds = win.getBounds();
          win.setBounds({
            x: bounds.x,
            y: bounds.y,
            width: savedFullWidth ?? DEFAULT_FULL_WIDTH,
            height: bounds.height,
          });
          if (wasMaximized) win.maximize();
          savedFullWidth = null;
        }
      } finally {
        modeTransition = false;
      }
    },
  );
  // Full view only. A divider drag moves the room and panels against each other
  // and must never reach the window; the dock computes its width outright in
  // window-set-compact instead.
  ipcMain.on('chickadee:window-set-panels', (e, totalPx: number, panelCount: number) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    const total = Math.max(0, Math.round(totalPx) || 0);
    const count = Math.max(0, Math.round(panelCount) || 0);
    const countChanged = count !== requestedPanelCount;
    const delta = total - panelsTotalWidth;
    panelsTotalWidth = total;
    requestedPanelCount = count;
    if (isCompact) return;
    // A divider drag changes `total` with the count unchanged: the room absorbs
    // it in CSS and main only records the new total.
    applyPanelDelta(win, countChanged ? delta : 0, count);
  });
  // Live width-only resize while docked (in-app sidebar drag handle + slider).
  ipcMain.on('chickadee:window-set-width', (e, px: number) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || !isCompact || overlayExpanded) return;
    const bounds = win.getBounds();
    const width = clampDockWidth(px);
    lastPushedCompactWidth = width; // renderer-driven; don't echo it back
    win.setBounds({ x: bounds.x, y: bounds.y, width, height: bounds.height });
  });
  // compactMode never flips, so only the window size changes — no room-view
  // flash, no video re-decode, no persisted exit.
  // The px is the OPEN overlay's own requirement, not one flat number: the
  // renderer knows which is open, main only clamps and applies it.
  ipcMain.on('chickadee:window-set-overlay-expand', (e, px: number) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    const wanted = Math.round(Number(px)) || 0;
    if (wanted > 0) {
      if (!isCompact) return;
      const b = win.getBounds();
      if (!overlayExpanded) {
        overlayExpanded = true;
        savedCompactWidth = b.width;
        win.setMaximumSize(0, 0); // lift the compact cap so the overlay gets room
      }
      // Never SHRINKS: a dock already wider than this overlay asks for keeps its
      // width, and a second overlay opening over the first can only grow it.
      const width = Math.max(savedCompactWidth ?? b.width, wanted);
      // Raise the floor too, not just the cap — the compact dock's minimum (as low
      // as COMPACT_MIN_WIDTH) otherwise stays registered, so an interactive drag
      // (or Aero snap) can shrink the window out from under the overlay's layout,
      // which has no responsive treatment below the width it asked for.
      win.setMinimumSize(width, NORMAL_MIN_HEIGHT);
      win.setBounds({ x: b.x, y: b.y, width, height: b.height });
    } else {
      if (!overlayExpanded) return;
      overlayExpanded = false;
      win.setMaximumSize(dockMaxWidth, 0);
      win.setMinimumSize(dockMinWidth, COMPACT_MIN_HEIGHT);
      const b = win.getBounds();
      const width = savedCompactWidth ?? COMPACT_WIDTH;
      lastPushedCompactWidth = width; // restoring a width the renderer already knows
      win.setBounds({ x: b.x, y: b.y, width, height: b.height });
      savedCompactWidth = null;
    }
  });
  // Escape hatch for a window that ended up somewhere unusable. Worth having
  // because the window is frameless: there is no OS title bar to drag it back.
  ipcMain.on('chickadee:window-reset-position', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (saveBoundsTimer) {
      clearTimeout(saveBoundsTimer);
      saveBoundsTimer = null;
    }
    // EVERY arrangement, not just the current one: the escape hatch should leave
    // nothing stale to restore next time the setup changes.
    saveSettings({ windowBounds: null, windowMaximized: false, windowLayouts: {}, sidebarWidthScale: 1.0 });
    savedCompactWidth = null;
    if (win.isMaximized()) win.unmaximize();
    // No setResizable() here either — see the note in window-set-compact above.
    const width =
      isCompact && !overlayExpanded
        ? clampDockWidth(COMPACT_WIDTH)
        : DEFAULT_FULL_WIDTH;
    win.setSize(width, DEFAULT_HEIGHT);
    win.center();
  });
}

export interface InitialWindow {
  startCompact: boolean;
  startCompactWidth: number;
  restored: Electron.Rectangle | null;
  /** Maximize before showing, so there is no unmaximized flash. */
  restoreMaximized: boolean;
}

/** Startup sizing, and the mode state it seeds. Only usable after app.whenReady(). */
export function resolveInitialWindow(): InitialWindow {
  // Read the persisted compact-mode flag up front so a relaunch into compact
  // mode opens at the right size instead of flashing full-size first.
  const startCompact = getSettings().compactMode ?? false;
  isCompact = startCompact;
  const startCompactWidth = clampCompactWidth(COMPACT_WIDTH * (getSettings().sidebarWidthScale ?? 1));

  // Clamped onto a display that actually exists right now. `screen` is only
  // usable after app.whenReady(). null = open centered at the defaults.
  const rememberBounds = getSettings().rememberWindowBounds;
  const displays = currentDisplays();
  const layout = selectLayout(getSettings().windowLayouts, displaySignature(displays), {
    bounds: getSettings().windowBounds,
    maximized: getSettings().windowMaximized,
  });
  const restored = rememberBounds
    ? resolveStartupBounds(
        layout.bounds,
        displays.map((d) => d.workArea),
        startCompact,
      )
    : null;
  // Relaunching straight into compact: remember the full-view width so the first
  // expand restores the wide layout instead of falling back to the default.
  savedFullWidth = restored && startCompact ? restored.width : null;
  return { startCompact, startCompactWidth, restored, restoreMaximized: rememberBounds && layout.maximized };
}

/** Drop a pending debounced save — the window is going away, nothing to record. */
export function cancelBoundsSave(): void {
  if (saveBoundsTimer) {
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = null;
  }
}

/** Bounds persistence + the dock-edge width push. */
export function attachWindowGeometry(win: BrowserWindow): void {
  // setMaximumSize covers normal edge drags, but Aero snap and
  // double-click-maximize can bypass it.
  win.on('will-resize', (e, newBounds) => {
    if (!isCompact || overlayExpanded) return;
    const clamped = clampDockWidth(newBounds.width);
    if (clamped !== newBounds.width) {
      e.preventDefault();
    }
  });

  // Debounced — these fire continuously while dragging.
  win.on('resize', () => {
    scheduleBoundsSave(win);
    // The dock's own win edge is a second way to resize the sidebar, so hand
    // the width to the renderer and let it run through the same committed handler
    // as the in-app divider. Skipped during a compact<->full switch, whose
    // intermediate widths are ours, not the user's.
    if (!isCompact || overlayExpanded || modeTransition) return;
    const width = win.getBounds().width;
    if (width === lastPushedCompactWidth) return; // echo of a width we just applied
    lastPushedCompactWidth = width;
    win.webContents.send('chickadee:compact-width-changed', width);
  });
  win.on('move', () => scheduleBoundsSave(win));
  win.on('maximize', () => scheduleBoundsSave(win));
  win.on('unmaximize', () => scheduleBoundsSave(win));
}

export { flushBoundsSave };
