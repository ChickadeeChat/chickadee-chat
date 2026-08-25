import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
} from 'electron';
import { type PersistedSettings } from '@chickadee/shared';
import { loadSettings, saveSettings, getSettings } from './settings';
import { loadDotEnv, buildConfig } from './config';
import {
  COMPACT_MAX_WIDTH,
  COMPACT_MIN_HEIGHT,
  COMPACT_MIN_WIDTH,
  COMPACT_WIDTH,
  DEFAULT_FULL_WIDTH,
  DEFAULT_HEIGHT,
  NORMAL_MIN_HEIGHT,
  NORMAL_MIN_WIDTH,
  OVERLAY_EXPAND_WIDTH,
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
import { registerPushToTalk, handleBeforeInput, setHotkeyMainWindow, stopHotkeys } from './hotkeys';
import { configureTray, setTrayMainWindow, destroyTray } from './tray';
import { configureScreenShare, setScreenShareMainWindow } from './screenShare';
import { configureFileTransfer, setFileTransferMainWindow } from './fileTransfer';
import { configureSoundboard, setSoundboardMainWindow } from './soundboardLibrary';
import { configureChatHistory, flushChatHistory } from './chatHistory';
import { registerLocalSignalingIpc, stopLocalSignaling } from './localSignaling';
import { configureCustomSfx, setCustomSfxMainWindow } from './customSfx';
import { configureAutoUpdate, setAutoUpdateMainWindow } from './autoUpdate';

// In dev, override userData per "instance slot" (default 0) so settings persist
// across restarts (a fixed dir) while two instances stay isolated — run a second
// one with CHICKADEE_INSTANCE=1. (A per-pid dir would lose settings every launch.)
// Packaged builds keep the real per-user userData.
if (!app.isPackaged) {
  const slot = process.env.CHICKADEE_INSTANCE ?? '0';
  app.setPath('userData', join(app.getPath('temp'), `chickadee-dev-${slot}`));
}

// Text antialiasing: force grayscale AA for every glyph, always.
//
// Chromium picks per-glyph subpixel AA (ClearType) for text it can prove sits
// on an opaque, UNCOMPOSITED surface, and silently falls back to grayscale AA
// for text that lands in a transparent compositor layer. An opacity transition
// merely NEXT TO text is enough to flip it: Chromium composites the animating
// element and re-layerizes the neighbours painted above it, so overlapping text
// is re-rasterized in the other AA mode for the duration of the transition and
// back again after — read as the name under a speaking avatar visibly shifting
// weight every time the ring fades in (.tile__avatar::after, whose glow
// overlaps .tile__badge), and the same on a hovered chat row
// (.chat-msg__actions). theme.css already asks for grayscale AA via
// `-webkit-font-smoothing: antialiased`, but that property is implemented on
// macOS ONLY and is a no-op on Windows — this switch is what actually delivers
// it here. With every glyph rasterized identically whatever layer it lands in,
// there is nothing left to flip, which fixes the whole class rather than the
// two spots we happened to notice. Must be set before app.whenReady().
app.commandLine.appendSwitch('disable-lcd-text');

loadDotEnv();

// Single-instance lock: without it, a launch attempt while the app is already
// running (e.g. the user double-clicking again because nothing appeared to
// happen — see the 'ready-to-show' fallback below) silently spawns a second,
// independently-hidden instance instead of surfacing the existing one,
// compounding the confusion. Scoped to userData (set above), so the dev
// per-CHICKADEE_INSTANCE-slot workflow (two isolated dev instances) is
// unaffected — only relaunching the SAME slot/packaged install conflicts.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// 'notifications' powers the renderer's transfer toasts (auto-accepts + offers
// while unfocused); without it the deny-by-default handler silently blocks them.
// Deny-by-default: anything not listed here is refused, so a new renderer API
// that needs permission fails silently until it's added. 'midi' backs the
// soundboard's MIDI pad triggers (non-sysex only — we never request sysex).
const GRANTED_PERMISSIONS = new Set(['media', 'display-capture', 'notifications', 'midi']);

function configureMediaPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(GRANTED_PERMISSIONS.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    GRANTED_PERMISSIONS.has(permission),
  );
}

// Sidebar-only "compact mode" (dock-style window): tracked here so the resize
// handler and createWindow()'s initial sizing branch agree on the current state.
let isCompact = false;
// Full-view width remembered on entering compact, so expanding restores the
// wide layout. Height is deliberately NOT part of this transition — it stays
// continuous across compact↔full (full view adopts whatever height the user
// left the dock at). Height IS persisted across launches, just as one value
// shared by both modes; only width is per-mode. Seeded from the persisted
// bounds in createWindow() so a relaunch straight into compact can still
// expand back to the remembered full width.
let savedFullWidth: number | null = null;
let wasMaximized = false;
// A sidebar modal (Settings, etc.) needs more width than the dock strip provides,
// so while one is open the docked window temporarily widens WITHOUT leaving compact
// mode. Distinct from the compact↔full transition above: compactMode never flips, so
// the docked layout + detached video stay put and this restores the exact dock width.
let overlayExpanded = false;
let savedCompactWidth: number | null = null;
// Last dock width pushed to the renderer after an OS edge-drag. Guards against
// the setWindowWidth → 'resize' → push → setWindowWidth feedback loop: an echo
// of a width we just sent is dropped instead of bouncing back.
let lastPushedCompactWidth: number | null = null;
// FULL VIEW side panels. Opening the chat or soundboard panel widens the window
// instead of squeezing the room, exactly as the compact dock already did.
//
// Total width the open side panels occupy, gutters included, and how many are
// open. Panels are FIXED-WIDTH columns and the room is the elastic one, so
// `window − panelsTotal` is reliably the room width — that is what gets
// PERSISTED, and what the dock restores on the way back to full view.
//
// The COUNT is the discriminator: it changing means a panel opened or closed and
// the window must move; the total changing on its own means a divider moved,
// which is bookkeeping only.
let panelsTotalWidth = 0;
let requestedPanelCount = 0;
// The dock width the renderer last asked for. Compared on every setCompact so a
// divider drag while docked re-applies (the dock follows its contents), which a
// mode-flag or panel-count comparison alone would miss.
let lastDockWidth = 0;
// The dock's currently allowed width range. Held here so the will-resize clamp
// and the live width IPC agree with the constraints setCompact applied — with
// panels docked these come from the renderer, so a static recompute would
// disagree with the window's own min/max.
let dockMinWidth = COMPACT_MIN_WIDTH;
let dockMaxWidth = COMPACT_MAX_WIDTH;

/** Clamp a dock width to the range currently in force. */
function clampDockWidth(px: number): number {
  return Math.max(dockMinWidth, Math.min(dockMaxWidth, Math.round(px)));
}
// True for the synchronous body of a compact↔full switch. setBounds/maximize/the
// size-constraint calls all emit 'resize' synchronously on Windows, and every
// intermediate width they report is a transition artifact, never a user drag —
// so the dock-width push is suppressed outright for the duration. Belt-and-braces
// with the mode flags being set before those calls (see window-set-compact): the
// flag order alone is a silent, easy-to-reintroduce dependency.
let modeTransition = false;

// Persisted-geometry writer. 'resize'/'move' fire continuously during a drag and
// saveSettings() is a synchronous writeFileSync, so every save is debounced;
// captureBounds() itself stays callable directly to flush on close.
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
      // Width is only meaningful in full view: the dock width lives in
      // sidebarWidthScale, and an overlay-expanded dock is a transient width.
      // In full view what's recorded is the ROOM width, so a relaunch reopens at
      // the room size and the panels re-add their own space. Persisting the
      // combined width would compound it on every launch.
      width:
        isCompact || overlayExpanded
          ? (prev?.width ?? DEFAULT_FULL_WIDTH)
          : Math.max(NORMAL_MIN_WIDTH, n.width - panelsTotalWidth),
    },
  };
  // Written twice on purpose: keyed by the CURRENT arrangement (re-read here,
  // not cached from launch — a monitor can be plugged in mid-session), and as
  // the flat most-recent pair that an arrangement we've never seen falls back
  // to. getAllDisplays() reads Chromium's cached screen list, and this whole
  // function is debounced, so the re-read is not a hot path.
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

/** Widen or narrow the window because a side panel opened or closed.
 *
 *  modeTransition suppresses the dock-width push, since the intermediate widths
 *  a setBounds produces are ours, not a user drag. */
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
    // The minimum is raised AFTER the width, never before, and that ordering is
    // load-bearing: setMinimumSize immediately snaps a narrower window up to it,
    // and that jump belongs to nobody's bookkeeping — raising it first and then
    // adding the panel on top counted the panels twice, which drifted the
    // persisted ROOM width upward on every compact round-trip. planPanelResize
    // clamps to this same minimum, so by here the window already clears it and
    // this call can never resize anything.
    win.setMinimumSize(minWidth, NORMAL_MIN_HEIGHT);
  } finally {
    modeTransition = false;
  }
}

function registerWindowControls(): void {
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
      // docked, a divider drag resizes a panel and the dock has to follow it (in
      // full view the room absorbs that, but the dock has no room). Comparing the
      // width is what catches those; the count alone would not.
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
            // The ROOM width, not the whole window: restoring the combined
            // width on expand and THEN re-adding the panels would count them
            // twice on every collapse/expand.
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
          // With panels docked the renderer supplies the range, because only it
          // knows the individual widths: just the OUTERMOST panel is elastic
          // here, so the floor depends on what the inner ones actually are. A
          // static per-count budget let the edge drag past that and squeeze them.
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
          // Dock is resizable (height + width), but width is capped.
          // NOTE: the window is already resizable (constructor) and we never toggle
          // it — calling setResizable() here would silently reset the min/max size on
          // Windows, leaving OS-edge drag unconstrained (infinite horizontal stretch).
          // So apply the size constraints and do NOT call setResizable.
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
          // Leave compact FIRST, before touching the window. setBounds/maximize below
          // emit 'resize' synchronously on Windows, and every listener that reads these
          // flags (the dock-width push to the renderer, the will-resize clamp,
          // captureBounds) would otherwise read the new FULL-view width as a dock
          // width — which the renderer maps straight into sidebarWidthScale, snapping
          // the sidebar to its 2.0 cap and persisting it, on every single expand.
          isCompact = false;
          lastDockWidth = 0;
          dockMinWidth = COMPACT_MIN_WIDTH;
          dockMaxWidth = COMPACT_MAX_WIDTH;
          lastPushedCompactWidth = null; // no dock width is in flight any more
          // Lift the dock's width cap, restore the wide layout, but keep the height.
          // (No setResizable here either — see the note above; it would reset min/max.)
          win.setMaximizable(true);
          win.setMaximumSize(0, 0);
          // The BARE minimum, not the panel-aware one: the width restored just
          // below is the ROOM width, which is legitimately narrower than a
          // two-panel minimum. applyPanelDelta() re-raises it in step with the
          // width it actually applies.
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
  // Full view: a side panel opened or closed, so the window grows or shrinks by
  // that panel's width. Fires ONLY on that transition — a divider drag moves the
  // room and the panels against each other and must never reach the window. The
  // compact dock computes its width outright in window-set-compact instead, so
  // this is a no-op there.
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
    // Only an open/close moves the window. A divider drag changes `total` with
    // the count unchanged — the room absorbs it in CSS, and all main has to do
    // is remember the new total so the persisted room width stays right.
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
  // Temporarily widen the docked window to host a modal, then restore. Keeps the
  // app in compact mode (compactMode never flips), so only the window size changes —
  // no room-view flash, no video re-decode, no persisted exit.
  ipcMain.on('chickadee:window-set-overlay-expand', (e, expand: boolean) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (expand) {
      if (!isCompact || overlayExpanded) return;
      overlayExpanded = true;
      const b = win.getBounds();
      savedCompactWidth = b.width;
      win.setMaximumSize(0, 0); // lift the compact cap so the overlay gets room
      win.setBounds({ x: b.x, y: b.y, width: OVERLAY_EXPAND_WIDTH, height: b.height });
    } else {
      if (!overlayExpanded) return;
      overlayExpanded = false;
      win.setMaximumSize(dockMaxWidth, 0);
      const b = win.getBounds();
      const width = savedCompactWidth ?? COMPACT_WIDTH;
      lastPushedCompactWidth = width; // restoring a width the renderer already knows
      win.setBounds({ x: b.x, y: b.y, width, height: b.height });
      savedCompactWidth = null;
    }
  });
  // Escape hatch for a window that ended up somewhere unusable: forget the
  // remembered rect and recenter at the mode's default size. Worth having
  // because the window is frameless — there's no OS title bar to drag it back.
  ipcMain.on('chickadee:window-reset-position', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (saveBoundsTimer) {
      clearTimeout(saveBoundsTimer);
      saveBoundsTimer = null;
    }
    // Clears EVERY arrangement, not just the current one — this is the "my
    // window is somewhere unusable" escape hatch, so it should leave nothing
    // stale behind to restore next time the setup changes.
    saveSettings({ windowBounds: null, windowMaximized: false, windowLayouts: {} });
    if (win.isMaximized()) win.unmaximize();
    // No setResizable() here either — see the note in window-set-compact above.
    const width =
      isCompact && !overlayExpanded
        ? clampDockWidth(COMPACT_WIDTH * (getSettings().sidebarWidthScale || 1))
        : DEFAULT_FULL_WIDTH;
    win.setSize(width, DEFAULT_HEIGHT);
    win.center();
  });
}

let mainWindow: BrowserWindow | null = null;
// Set when the app is genuinely quitting, so the close-to-tray handler knows to
// let the window actually close (vs. hiding it on a normal 'X' click).
let isQuitting = false;

function createWindow(): void {
  const config = buildConfig();

  // Read the persisted compact-mode flag up front so a relaunch into compact
  // mode opens at the right size instead of flashing full-size first.
  const startCompact = getSettings().compactMode ?? false;
  isCompact = startCompact;
  const startCompactWidth = clampCompactWidth(COMPACT_WIDTH * (getSettings().sidebarWidthScale ?? 1));

  // Reopen where the user left the window ON THIS DISPLAY ARRANGEMENT, clamped
  // onto a display that actually exists right now. `screen` is only usable
  // after app.whenReady(), which is where createWindow() is called from.
  // null = open centered at the defaults.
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

  const window = new BrowserWindow({
    // In compact the width comes from sidebarWidthScale, not the persisted rect
    // (which holds the FULL-view width) — but x/y/height are shared by both modes.
    ...(restored ? { x: restored.x, y: restored.y } : {}),
    width: startCompact ? startCompactWidth : (restored?.width ?? DEFAULT_FULL_WIDTH),
    height: restored?.height ?? DEFAULT_HEIGHT,
    minWidth: startCompact ? COMPACT_MIN_WIDTH : NORMAL_MIN_WIDTH,
    minHeight: startCompact ? COMPACT_MIN_HEIGHT : NORMAL_MIN_HEIGHT,
    maxWidth: startCompact ? COMPACT_MAX_WIDTH : undefined,
    resizable: true,
    maximizable: !startCompact,
    show: false,
    frame: false,
    autoHideMenuBar: true,
    alwaysOnTop: getSettings().alwaysOnTop,
    backgroundColor: '#e9e9e9',
    title: 'Chickadee Chat',
    webPreferences: {
      // Main and preload are built as CommonJS (the package is not
      // "type": "module"), so the preload is index.js. Keeping these in sync
      // is essential — a wrong extension leaves window.chickadee undefined.
      preload: join(__dirname, '../preload/index.js'),
      // Chromium sandbox on for defense-in-depth. The preload only uses
      // sandbox-safe APIs (contextBridge/ipcRenderer/webFrame) and reads its
      // config from process.argv (additionalArguments), both of which work in a
      // sandboxed preload. @chickadee/shared is bundled in (pure TS, no node
      // builtins), so no disallowed require() is emitted.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // DevTools (Ctrl+Shift+I) only in development; disabled in the packaged build.
      devTools: !app.isPackaged,
      // Keep the renderer responsive (mic toggles, PTT) when unfocused/minimized.
      backgroundThrottling: false,
      // Pass runtime config to the preload synchronously via argv.
      additionalArguments: [`--chickadee-config=${JSON.stringify(config)}`],
    },
  });

  // Reopen maximized if that's how it was left. Safe to do before the window is
  // shown ('ready-to-show' reveals it), so there's no unmaximized flash. Skipped
  // in compact mode, which is constructed non-maximizable.
  if (rememberBounds && layout.maximized && !startCompact) {
    window.maximize();
  }

  const revealWindow = (): void => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    if (!window.isVisible()) window.show();
    window.focus();
  };

  window.on('ready-to-show', revealWindow);

  // Fallback: on some cold starts 'ready-to-show' stalls indefinitely (observed
  // in practice — a compositor/first-frame hiccup, not consistently
  // reproducible) and never fires at all, leaving the window permanently
  // invisible with only the tray icon to click. If that happens, force it
  // visible anyway after a few seconds rather than trust 'ready-to-show' alone
  // — a rare, brief unstyled flash beats an app stuck invisible forever.
  const readyToShowFallback = setTimeout(revealWindow, 4000);
  window.once('ready-to-show', () => clearTimeout(readyToShowFallback));

  // Belt-and-suspenders: enforce the compact width cap on any user resize path
  // (edge drag, Aero snap, double-click-maximize). setMaximumSize covers normal
  // edge drags, but snap/maximize can bypass it; clamp the requested bounds here.
  window.on('will-resize', (e, newBounds) => {
    if (!isCompact || overlayExpanded) return;
    const clamped = clampDockWidth(newBounds.width);
    if (clamped !== newBounds.width) {
      e.preventDefault();
    }
  });

  // Remember the window's geometry across launches (debounced — these fire
  // continuously while dragging).
  window.on('resize', () => {
    scheduleBoundsSave(window);
    // Dragging the dock's own window edge is a second way to resize the sidebar;
    // hand the width to the renderer so it runs through the same committed
    // handler as the in-app divider (which persists it as sidebarWidthScale).
    // Sent with panels docked too: the renderer inverts `sidebar + panels` to
    // resize the OUTERMOST panel, which is unambiguous (it used to be skipped
    // because mapping the width back to a sidebar width was not). Still skipped
    // during a compact↔full switch, whose intermediate widths are ours, not the
    // user's.
    if (!isCompact || overlayExpanded || modeTransition) return;
    const width = window.getBounds().width;
    if (width === lastPushedCompactWidth) return; // echo of a width we just applied
    lastPushedCompactWidth = width;
    window.webContents.send('chickadee:compact-width-changed', width);
  });
  window.on('move', () => scheduleBoundsSave(window));
  window.on('maximize', () => scheduleBoundsSave(window));
  window.on('unmaximize', () => scheduleBoundsSave(window));

  // Tell the renderer when the window becomes invisible (minimized/hidden) so it
  // can detach incoming video streams and stop decoding frames nobody can see.
  // Focus/blur is *not* enough — a window on a 2nd monitor is unfocused but
  // visible and must keep decoding; document.hidden doesn't flip on minimize.
  const sendVisibility = (): void => {
    if (window.isDestroyed()) return;
    const visible = !window.isMinimized() && window.isVisible();
    window.webContents.send('chickadee:window-visibility', visible);
  };
  window.on('minimize', sendVisibility);
  window.on('restore', sendVisibility);
  window.on('hide', sendVisibility);
  window.on('show', sendVisibility);

  // Close-to-tray: when the user's preference is 'tray' and we aren't quitting,
  // hide the window instead of closing it so voice stays connected in the
  // background. getSettings() reflects live changes from the renderer.
  window.on('close', (e) => {
    // Flush any pending geometry write synchronously — quitting right after a
    // move/resize would otherwise lose it with the debounce still armed.
    flushBoundsSave(window);
    if (!isQuitting && getSettings().closeBehavior === 'tray') {
      e.preventDefault();
      window.hide();
    }
  });

  // Surface preload load failures (they would otherwise be silent).
  window.webContents.on('preload-error', (_e, preloadPath, error) => {
    console.error('preload-error', preloadPath, error);
  });

  // PTT and Mute fallback for when the window is in the foreground: uiohook-napi's global
  // hook doesn't fire while Chromium is the active window, so before-input-event
  // covers the in-focus case. pttIsHeld and muteIsHeld coordinate between the two
  // sources so only one sends the IPC message per physical press.
  window.webContents.on('before-input-event', (_event, input) => {
    handleBeforeInput(window, input);
  });

  // Open external links in the user's browser, never inside the app window.
  // Scheme-allowlisted: shell.openExternal hands the URL to the OS, so without
  // this it would launch anything the shell knows how to handle (file://,
  // smb://, ms-msdt:, ...). Today every caller is a hardcoded https link in
  // LegalModal, but the moment chat gains linkification this becomes a
  // one-click launcher for peer-supplied URLs, and that change wouldn't
  // obviously touch this file.
  window.webContents.setWindowOpenHandler(({ url }) => {
    let protocol: string;
    try {
      protocol = new URL(url).protocol;
    } catch {
      return { action: 'deny' }; // unparseable — never hand it to the OS
    }
    if (protocol === 'https:' || protocol === 'http:') {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // The app never navigates after load (programmatic loadURL/loadFile don't
  // emit this). Blocks e.g. a stray OS file drop navigating to file:// —
  // belt-and-suspenders under the renderer's own dragover/drop preventDefault.
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  if (process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'));
  }

  mainWindow = window;
  window.on('closed', () => {
    clearTimeout(readyToShowFallback);
    if (saveBoundsTimer) {
      clearTimeout(saveBoundsTimer);
      saveBoundsTimer = null;
    }
    if (mainWindow === window) mainWindow = null;
    setHotkeyMainWindow(null);
    setTrayMainWindow(null);
    setFileTransferMainWindow(null);
    setSoundboardMainWindow(null);
    setCustomSfxMainWindow(null);
    setAutoUpdateMainWindow(null);
    setScreenShareMainWindow(null);
  });

  setHotkeyMainWindow(window);
  setTrayMainWindow(window);
  setFileTransferMainWindow(window);
  setSoundboardMainWindow(window);
  setCustomSfxMainWindow(window);
  setAutoUpdateMainWindow(window);
  setScreenShareMainWindow(window);
}

app.on('render-process-gone', (_e, _wc, details) => {
  console.error('render-process-gone', details);
});

app.on('second-instance', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
});

app.whenReady().then(() => {
  loadSettings();

  // Required on Windows for toast notifications + taskbar overlay badges to work in
  // packaged builds (Electron does not set this automatically). Was previously set by
  // the now-removed profiler module. Match the electron-builder appId.
  if (process.platform === 'win32') app.setAppUserModelId('com.chickadee.chat');

  // Reconcile OS-level prefs with the persisted settings on launch.
  app.setLoginItemSettings({ openAtLogin: getSettings().launchOnStartup });

  // Synchronous settings handoff to the preload (replaces passing settings via argv,
  // which has a length limit the base64 avatar could overflow). Registered before
  // createWindow() so the preload's sendSync always has a loaded value to return.
  ipcMain.on('chickadee:get-settings', (e) => {
    e.returnValue = getSettings();
  });
  ipcMain.handle('chickadee:save-settings', (_e, partial: Partial<PersistedSettings>) =>
    saveSettings(partial),
  );
  ipcMain.handle('chickadee:set-login-item', (_e, openAtLogin: boolean) => {
    app.setLoginItemSettings({ openAtLogin });
  });
  ipcMain.handle('chickadee:set-always-on-top', (_e, on: boolean) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(on);
  });
  ipcMain.handle('chickadee:write-clipboard', (_e, text: string) => {
    clipboard.writeText(text);
  });
  ipcMain.handle('chickadee:set-badge', (_e, count: number, dataUrl: string | null) => {
    if (process.platform === 'darwin') {
      app.setBadgeCount(count);
    }
    if (process.platform === 'win32') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (count > 0 && dataUrl) {
          const image = nativeImage.createFromDataURL(dataUrl);
          mainWindow.setOverlayIcon(image, `${count} unread messages`);
        } else {
          mainWindow.setOverlayIcon(null, '');
        }
      }
    }
  });

  configureMediaPermissions();
  configureScreenShare();
  configureFileTransfer();
  configureSoundboard();
  configureChatHistory();
  configureCustomSfx();
  configureAutoUpdate();
  registerWindowControls();
  registerLocalSignalingIpc();
  registerPushToTalk();
  configureTray();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((err) => {
  console.error('Failed during app startup:', err);
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  stopHotkeys();
  globalShortcut.unregisterAll();
  destroyTray();
  // Synchronous, so the last messages of a session survive a clean quit rather
  // than dying with the debounce timer.
  flushChatHistory();
  // Fire-and-forget: will-quit can't await, and the OS reclaims the port on
  // exit regardless. This just closes peers cleanly when there's time.
  void stopLocalSignaling();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
