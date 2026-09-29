import { BrowserWindow, screen } from 'electron';
import { handleSend } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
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
  clampBoundsToWorkArea,
  clampCompactWidth,
  displaySignature,
  fitWindowSize,
  rememberLayout,
  resolveStartupBounds,
  selectLayout,
  toWindowPx,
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

/** windowSize.ts constants are CSS px; this is the one place main converts them. */
function px(cssPx: number): number {
  return toWindowPx(cssPx, getSettings().uiScale);
}

/** A CSS size in window px, capped at the screen the window is on. */
function fitToScreen(cssWidth: number, cssHeight: number, win: BrowserWindow): { width: number; height: number } {
  return fitWindowSize(cssWidth, cssHeight, getSettings().uiScale, screen.getDisplayMatching(win.getBounds()).workArea);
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
      // Full view only: the dock width lives in sidebarWidthScale.
      width: isCompact || overlayExpanded ? (prev?.width ?? px(DEFAULT_FULL_WIDTH)) : n.width,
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

export function registerWindowControls(): void {
  handleSend('chickadee:window-minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
  handleSend('chickadee:window-maximize-toggle', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  handleSend('chickadee:window-close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());
  handleSend(
    'chickadee:window-set-compact',
    (e, compact, dock) => {
      const win = BrowserWindow.fromWebContents(e.sender);
      if (!win) return;
      const count = compact ? Math.max(0, Math.round(dock?.panelCount ?? 0) || 0) : 0;
      // Re-apply whenever the DOCK ITSELF changed, not just on a mode flip: while
      // docked, a divider drag resizes a panel and the dock must follow (the dock
      // has no room to absorb it). The count alone would not catch that, and the
      // width alone misses the balance drag, which keeps it but moves the range.
      const dockWidth = compact ? Math.round(dock?.width ?? px(COMPACT_WIDTH)) : 0;
      // With a panel docked the renderer supplies the range, because only it
      // knows the individual widths: only the OUTERMOST panel is elastic, so
      // the floor depends on what the inner ones actually are. The sidebar
      // alone keeps its own range. Either way the title bar needs
      // COMPACT_MIN_WIDTH, which the mini rail's narrower contents can undercut.
      const minWidth = Math.max(px(COMPACT_MIN_WIDTH), count > 0 && dock ? Math.round(dock.min) : 0);
      const maxWidth = count > 0 && dock ? Math.round(dock.max) : px(COMPACT_MAX_WIDTH);
      const unchanged = dockWidth === lastDockWidth && minWidth === dockMinWidth && maxWidth === dockMaxWidth;
      if (compact === isCompact && (!compact || unchanged)) return;
      lastDockWidth = dockWidth;
      if (compact && isCompact && overlayExpanded) {
        // Changed under an open overlay (Reset layout, a panel closed from
        // Settings): applying it now would shrink the window under the overlay,
        // so the overlay's close restores this dock instead.
        dockMinWidth = minWidth;
        dockMaxWidth = maxWidth;
        savedCompactWidth = clampDockWidth(dockWidth);
        return;
      }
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
            savedFullWidth = win.getBounds().width;
          }
          isCompact = true;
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
          const minHeight = fitToScreen(COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT, win).height;
          win.setMinimumSize(minWidth, minHeight);
          win.setMaximumSize(maxWidth, 0);
          const bounds = win.getBounds();
          win.setBounds({
            x: bounds.x,
            y: bounds.y,
            width,
            // Continuous across the transition, unless a UI Scale change raised the
            // floor: setMinimumSize alone never resizes a window already below it.
            height: Math.max(bounds.height, minHeight),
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
          const min = fitToScreen(NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT, win);
          win.setMinimumSize(min.width, min.height);
          const bounds = win.getBounds();
          win.setBounds({
            x: bounds.x,
            y: bounds.y,
            // The saved width was window px at whatever UI Scale was set when docking.
            width: Math.max(min.width, savedFullWidth ?? fitToScreen(DEFAULT_FULL_WIDTH, DEFAULT_HEIGHT, win).width),
            height: Math.max(bounds.height, min.height),
          });
          if (wasMaximized) win.maximize();
          savedFullWidth = null;
        }
      } finally {
        modeTransition = false;
      }
    },
  );
  // Live width-only resize while docked (in-app sidebar drag handle + slider).
  handleSend('chickadee:window-set-width', (e, widthPx) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || !isCompact || overlayExpanded) return;
    const bounds = win.getBounds();
    const width = clampDockWidth(widthPx);
    lastPushedCompactWidth = width; // renderer-driven; don't echo it back
    win.setBounds({ x: bounds.x, y: bounds.y, width, height: bounds.height });
  });
  // compactMode never flips, so only the window size changes — no room-view
  // flash, no video re-decode, no persisted exit.
  // The px is the OPEN overlay's own requirement, not one flat number: the
  // renderer knows which is open, main only clamps and applies it.
  handleSend('chickadee:window-set-overlay-expand', (e, widthPx) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    const wanted = Math.round(Number(widthPx)) || 0;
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
      const minHeight = fitToScreen(NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT, win).height;
      win.setMinimumSize(width, minHeight);
      win.setBounds({ x: b.x, y: b.y, width, height: Math.max(b.height, minHeight) });
    } else {
      if (!overlayExpanded) return;
      overlayExpanded = false;
      win.setMaximumSize(dockMaxWidth, 0);
      const minHeight = fitToScreen(COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT, win).height;
      win.setMinimumSize(dockMinWidth, minHeight);
      const b = win.getBounds();
      const width = savedCompactWidth ?? px(COMPACT_WIDTH);
      lastPushedCompactWidth = width; // restoring a width the renderer already knows
      win.setBounds({ x: b.x, y: b.y, width, height: Math.max(b.height, minHeight) });
      savedCompactWidth = null;
    }
  });
  // Escape hatch for a window that ended up somewhere unusable. Worth having
  // because the window is frameless: there is no OS title bar to drag it back.
  handleSend('chickadee:window-reset-position', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (saveBoundsTimer) {
      clearTimeout(saveBoundsTimer);
      saveBoundsTimer = null;
    }
    // EVERY arrangement, not just the current one: the escape hatch should leave
    // nothing stale to restore next time the setup changes.
    saveSettings({ windowBounds: null, windowMaximized: false, windowLayouts: {}, sidebarWidthScale: 1.0 });
    // What an expand from the dock restores, so a reset made while docked resets full view too.
    savedFullWidth = null;
    wasMaximized = false;
    if (win.isMaximized()) win.unmaximize();
    // No setResizable() here either — see the note in window-set-compact above.
    const size = fitToScreen(DEFAULT_FULL_WIDTH, DEFAULT_HEIGHT, win);
    win.setSize(isCompact && !overlayExpanded ? clampDockWidth(px(COMPACT_WIDTH)) : size.width, size.height);
    win.center();
  });
}

/** Re-applies the full-view minimum after a UI Scale change. The dock needs no
 *  call: its bounds are renderer-computed window px, re-sent on a scale change. */
export function applyUiScale(win: BrowserWindow): void {
  if (win.isDestroyed() || isCompact) return;
  const min = fitToScreen(NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT, win);
  win.setMinimumSize(min.width, min.height);
  if (win.isMaximized() || win.isFullScreen()) return;
  // setMinimumSize only constrains the NEXT resize on Windows: a window already
  // below it kept its size, a broken layout at the new scale, until dragged. So
  // grow it here, kept on its screen since the frameless title bar must stay
  // reachable.
  const b = win.getBounds();
  if (b.width >= min.width && b.height >= min.height) return;
  win.setBounds(clampBoundsToWorkArea(b, screen.getDisplayMatching(b).workArea, min.width, min.height));
}

export interface InitialWindow {
  startCompact: boolean;
  /** Window px, ready for the BrowserWindow constructor. x/y only when restored. */
  bounds: { x?: number; y?: number; width: number; height: number };
  minWidth: number;
  minHeight: number;
  maxWidth: number | undefined;
  /** Maximize before showing, so there is no unmaximized flash. */
  restoreMaximized: boolean;
}

/** Startup sizing, and the mode state it seeds. Only usable after app.whenReady(). */
export function resolveInitialWindow(): InitialWindow {
  // Read the persisted compact-mode flag up front so a relaunch into compact
  // mode opens at the right size instead of flashing full-size first.
  const startCompact = getSettings().compactMode ?? false;
  isCompact = startCompact;
  const scale = getSettings().uiScale;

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
        scale,
      )
    : null;
  // Relaunching straight into compact: remember the full-view width so the first
  // expand restores the wide layout instead of falling back to the default.
  savedFullWidth = restored && startCompact ? restored.width : null;

  const workArea = (restored ? screen.getDisplayMatching(restored) : screen.getPrimaryDisplay()).workArea;
  const size = fitWindowSize(DEFAULT_FULL_WIDTH, DEFAULT_HEIGHT, scale, workArea);
  const min = startCompact
    ? fitWindowSize(COMPACT_MIN_WIDTH, COMPACT_MIN_HEIGHT, scale, workArea)
    : fitWindowSize(NORMAL_MIN_WIDTH, NORMAL_MIN_HEIGHT, scale, workArea);
  if (startCompact) {
    // Until the renderer sends its own dock bounds, the will-resize clamp uses these.
    dockMinWidth = toWindowPx(COMPACT_MIN_WIDTH, scale);
    dockMaxWidth = toWindowPx(COMPACT_MAX_WIDTH, scale);
  }
  return {
    startCompact,
    bounds: {
      ...(restored ? { x: restored.x, y: restored.y } : {}),
      // In compact the width comes from sidebarWidthScale, not the persisted rect
      // (which holds the FULL-view width); x/y/height are shared by both modes.
      width: startCompact
        ? toWindowPx(clampCompactWidth(COMPACT_WIDTH * (getSettings().sidebarWidthScale ?? 1)), scale)
        : (restored?.width ?? size.width),
      height: restored?.height ?? size.height,
    },
    minWidth: min.width,
    minHeight: min.height,
    maxWidth: startCompact ? dockMaxWidth : undefined,
    restoreMaximized: rememberBounds && layout.maximized,
  };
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
    pushToRenderer('chickadee:compact-width-changed', width);
  });
  win.on('move', () => scheduleBoundsSave(win));
  win.on('maximize', () => scheduleBoundsSave(win));
  win.on('unmaximize', () => scheduleBoundsSave(win));
}

export { flushBoundsSave };
