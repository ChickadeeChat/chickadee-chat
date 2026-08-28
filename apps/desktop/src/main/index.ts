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
import { handleInvoke } from './ipcHandle';

// A fixed dir per "instance slot", so settings persist across restarts while a
// second instance (CHICKADEE_INSTANCE=1) stays isolated. A per-pid dir would
// lose settings every launch.
if (!app.isPackaged) {
  const slot = process.env.CHICKADEE_INSTANCE ?? '0';
  app.setPath('userData', join(app.getPath('temp'), `chickadee-dev-${slot}`));
}

// Forces grayscale AA for every glyph. Chromium otherwise picks subpixel AA
// (ClearType) for text on an opaque uncomposited surface and grayscale for text
// in a transparent compositor layer, so an opacity transition merely NEXT TO
// text re-rasterizes it mid-transition and the glyph weight visibly shifts.
// theme.css's `-webkit-font-smoothing: antialiased` does NOT do this — that
// property is macOS-only and a no-op on Windows. Must precede app.whenReady().
app.commandLine.appendSwitch('disable-lcd-text');

loadDotEnv();

// Without it, double-clicking again because nothing appeared to happen (see the
// 'ready-to-show' fallback below) silently spawns a second, independently-hidden
// instance. Scoped to userData, so the per-slot dev workflow is unaffected.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Deny-by-default: anything not listed is refused, so a new renderer API that
// needs permission fails SILENTLY until it is added here. 'notifications' backs
// the transfer toasts, 'midi' the soundboard pad triggers.
const GRANTED_PERMISSIONS = new Set(['media', 'display-capture', 'notifications', 'midi']);

function configureMediaPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(GRANTED_PERMISSIONS.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    GRANTED_PERMISSIONS.has(permission),
  );
}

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
// Lets the close-to-tray handler distinguish a real quit from an 'X' click.
let isQuitting = false;

function createWindow(): void {
  const config = buildConfig();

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
      // The preload must stay sandbox-safe: contextBridge/ipcRenderer/webFrame
      // and process.argv only. @chickadee/shared is bundled in (pure TS, no node
      // builtins), so no disallowed require() is emitted.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: !app.isPackaged,
      // Keep the renderer responsive (mic toggles, PTT) when unfocused/minimized.
      backgroundThrottling: false,
      additionalArguments: [`--chickadee-config=${JSON.stringify(config)}`],
    },
  });

  // Before the window is shown, so there is no unmaximized flash. Skipped in
  // compact mode, which is constructed non-maximizable.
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

  // On some cold starts 'ready-to-show' never fires at all (observed; a
  // compositor/first-frame hiccup, not reproducible on demand), leaving the window
  // permanently invisible with only the tray icon to click. A rare brief unstyled
  // flash beats an app stuck invisible forever.
  const readyToShowFallback = setTimeout(revealWindow, 4000);
  window.once('ready-to-show', () => clearTimeout(readyToShowFallback));

  // setMaximumSize covers normal edge drags, but Aero snap and
  // double-click-maximize can bypass it.
  window.on('will-resize', (e, newBounds) => {
    if (!isCompact || overlayExpanded) return;
    const clamped = clampDockWidth(newBounds.width);
    if (clamped !== newBounds.width) {
      e.preventDefault();
    }
  });

  // Debounced — these fire continuously while dragging.
  window.on('resize', () => {
    scheduleBoundsSave(window);
    // The dock's own window edge is a second way to resize the sidebar, so hand
    // the width to the renderer and let it run through the same committed handler
    // as the in-app divider. Skipped during a compact<->full switch, whose
    // intermediate widths are ours, not the user's.
    if (!isCompact || overlayExpanded || modeTransition) return;
    const width = window.getBounds().width;
    if (width === lastPushedCompactWidth) return; // echo of a width we just applied
    lastPushedCompactWidth = width;
    window.webContents.send('chickadee:compact-width-changed', width);
  });
  window.on('move', () => scheduleBoundsSave(window));
  window.on('maximize', () => scheduleBoundsSave(window));
  window.on('unmaximize', () => scheduleBoundsSave(window));

  // Lets the renderer stop decoding frames nobody can see. Focus/blur is NOT
  // enough — a window on a 2nd monitor is unfocused but visible and must keep
  // decoding — and document.hidden doesn't flip on minimize.
  const sendVisibility = (): void => {
    if (window.isDestroyed()) return;
    const visible = !window.isMinimized() && window.isVisible();
    window.webContents.send('chickadee:window-visibility', visible);
  };
  window.on('minimize', sendVisibility);
  window.on('restore', sendVisibility);
  window.on('hide', sendVisibility);
  window.on('show', sendVisibility);

  // Hiding rather than closing keeps voice connected in the background.
  window.on('close', (e) => {
    // Quitting right after a move/resize would otherwise lose it with the debounce still armed.
    flushBoundsSave(window);
    if (!isQuitting && getSettings().closeBehavior === 'tray') {
      e.preventDefault();
      window.hide();
    }
  });

  // These are otherwise silent.
  window.webContents.on('preload-error', (_e, preloadPath, error) => {
    console.error('preload-error', preloadPath, error);
  });

  // uiohook-napi's global hook doesn't fire while Chromium is the active window,
  // so this covers the in-focus case. pttIsHeld/muteIsHeld coordinate the two
  // sources so only one sends the IPC message per physical press.
  window.webContents.on('before-input-event', (_event, input) => {
    handleBeforeInput(window, input);
  });

  // Scheme-allowlisted because shell.openExternal hands the URL to the OS, which
  // would otherwise launch anything it knows how to handle (file://, smb://,
  // ms-msdt:, ...). Chat linkification means PEER-CONTROLLED URLs reach here, so
  // this is layer 3 of 3 — lib/chatText.ts only mints http(s) candidates and
  // sanitizeExternalUrl re-checks before an <a href> exists. Layer 2 is not
  // redundant: an in-page javascript:/data: href is executed by Chromium in the
  // renderer and never reaches this handler at all.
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

  // The app never navigates after load (programmatic loadURL/loadFile don't emit
  // this). Blocks a stray OS file drop navigating to file://, under the
  // renderer's own dragover/drop preventDefault.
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

  // Required on Windows for toast notifications + taskbar overlay badges in
  // packaged builds; Electron does not set it automatically. Must match the
  // electron-builder appId.
  if (process.platform === 'win32') app.setAppUserModelId('com.chickadee.chat');

  // Reconcile OS-level prefs with the persisted settings on launch.
  app.setLoginItemSettings({ openAtLogin: getSettings().launchOnStartup });

  // Synchronous settings handoff to the preload (replaces passing settings via argv,
  // which has a length limit the base64 avatar could overflow). Registered before
  // createWindow() so the preload's sendSync always has a loaded value to return.
  ipcMain.on('chickadee:get-settings', (e) => {
    e.returnValue = getSettings();
  });
  handleInvoke('chickadee:save-settings', (_e, partial: Partial<PersistedSettings>) =>
    saveSettings(partial),
  );
  handleInvoke('chickadee:set-login-item', (_e, openAtLogin: boolean) => {
    app.setLoginItemSettings({ openAtLogin });
  });
  handleInvoke('chickadee:set-always-on-top', (_e, on: boolean) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setAlwaysOnTop(on);
  });
  handleInvoke('chickadee:write-clipboard', (_e, text: string) => {
    clipboard.writeText(text);
  });
  handleInvoke('chickadee:set-badge', (_e, count: number, dataUrl: string | null) => {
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
