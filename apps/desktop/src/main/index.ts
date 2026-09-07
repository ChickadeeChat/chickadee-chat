import { join } from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  globalShortcut,
  ipcMain,
  nativeImage,
  protocol,
  session,
  shell,
} from 'electron';
import { type PersistedSettings } from '@chickadee/shared';
import { loadSettings, saveSettings, getSettings, configureSettingsIo, setSettingsMainWindow } from './settings';
import { loadDotEnv, buildConfig } from './config';
import {
  COMPACT_MAX_WIDTH,
  COMPACT_MIN_HEIGHT,
  COMPACT_MIN_WIDTH,
  DEFAULT_FULL_WIDTH,
  DEFAULT_HEIGHT,
  NORMAL_MIN_HEIGHT,
  NORMAL_MIN_WIDTH,
} from './windowSize';
import { registerPushToTalk, handleBeforeInput, setHotkeyMainWindow, stopHotkeys } from './hotkeys';
import { configureTray, setTrayMainWindow, destroyTray } from './tray';
import { configureScreenShare, setScreenShareMainWindow } from './screenShare';
import { configureFileTransfer, setFileTransferMainWindow } from './fileTransfer';
import { configureSoundboard, setSoundboardMainWindow } from './soundboardLibrary';
import { configureChatHistory, flushChatHistory } from './chatHistory';
import { configureChatImageCache, destroyImageWrites, setChatImageMainWindow } from './chatImageCache';
import { registerLocalSignalingIpc, stopLocalSignaling } from './localSignaling';
import { configureCustomSfx, setCustomSfxMainWindow } from './customSfx';
import { configureAutoUpdate, setAutoUpdateMainWindow } from './autoUpdate';
import { configureIdle, setIdleMainWindow } from './idle';
import { handleInvoke } from './ipcHandle';
import {
  attachWindowGeometry,
  cancelBoundsSave,
  flushBoundsSave,
  registerWindowControls,
  resolveInitialWindow,
} from './windowManager';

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

// Serves the content-addressed chat image cache to <img src>. A scheme
// registered after the session exists is SILENTLY ignored, so like the switch
// above this must precede app.whenReady().
//
// corsEnabled is NOT optional here, and its absence fails in a way that looks
// like a broken file: chat images set crossOrigin="anonymous" (so "Copy image"
// can draw them into a canvas untainted), which makes every fetch a CORS
// request, and a scheme without this privilege refuses those no matter what
// Access-Control-Allow-Origin the handler returns. An <img> WITHOUT
// crossOrigin — the composer's attachment chip — keeps working throughout,
// which is what makes it read as "only the big image is broken".
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'chickadee-img',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
]);

loadDotEnv();

// Without it, double-clicking again because nothing appeared to happen (see the
// 'ready-to-show' fallback below) silently spawns a second, independently-hidden
// instance. Scoped to userData, so the per-slot dev workflow is unaffected.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}

// Deny-by-default: anything not listed is refused, so a new renderer API that
// needs permission fails SILENTLY until it is added here. 'notifications' backs
// the transfer toasts. Web MIDI asks for 'midiSysex' even at { sysex: false },
// so the soundboard pads need BOTH: 'midi' alone rejects requestMIDIAccess.
const GRANTED_PERMISSIONS = new Set(['media', 'display-capture', 'notifications', 'midi', 'midiSysex']);

// What the frame paints before the renderer's first frame. Mirrors `--bg` in
// theme.css per theme — a fixed light grey here flashed white on every launch of
// the dark default.
const WINDOW_BACKGROUND: Record<PersistedSettings['theme'], string> = {
  light: '#eae4d8',
  dark: '#070d0d',
};

function configureMediaPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(GRANTED_PERMISSIONS.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    GRANTED_PERMISSIONS.has(permission),
  );
}


let mainWindow: BrowserWindow | null = null;
// Lets the close-to-tray handler distinguish a real quit from an 'X' click.
let isQuitting = false;

function createWindow(): void {
  const config = buildConfig();

  const { startCompact, startCompactWidth, restored, restoreMaximized } = resolveInitialWindow();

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
    backgroundColor: WINDOW_BACKGROUND[getSettings().theme] ?? WINDOW_BACKGROUND.dark,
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
  if (restoreMaximized && !startCompact) {
    window.maximize();
  }

  const revealWindow = (): void => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    if (!window.isVisible()) window.show();
    window.focus();
  };

  // Minimize, never hide: the Tray is created lazily on the renderer's first
  // set-tray-icon, so a window hidden this early would have nothing to come back
  // from — minimizing leaves the taskbar button. Applies to EVERY launch (no
  // --hidden login-item arg), so boot-launch and a manual launch behave alike.
  const initialReveal = (): void => {
    if (window.isDestroyed()) return;
    if (getSettings().startMinimized) {
      window.showInactive();
      window.minimize();
      return;
    }
    revealWindow();
  };

  window.on('ready-to-show', initialReveal);

  // On some cold starts 'ready-to-show' never fires at all (observed; a
  // compositor/first-frame hiccup, not reproducible on demand), leaving the window
  // permanently invisible with only the tray icon to click. A rare brief unstyled
  // flash beats an app stuck invisible forever.
  const readyToShowFallback = setTimeout(initialReveal, 4000);
  window.once('ready-to-show', () => clearTimeout(readyToShowFallback));

  attachWindowGeometry(window);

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
    cancelBoundsSave();
    if (mainWindow === window) mainWindow = null;
    setHotkeyMainWindow(null);
    setTrayMainWindow(null);
    setFileTransferMainWindow(null);
    setSoundboardMainWindow(null);
    setChatImageMainWindow(null);
    setCustomSfxMainWindow(null);
    setAutoUpdateMainWindow(null);
    setScreenShareMainWindow(null);
    setIdleMainWindow(null);
    setSettingsMainWindow(null);
  });

  setHotkeyMainWindow(window);
  setTrayMainWindow(window);
  setFileTransferMainWindow(window);
  setSoundboardMainWindow(window);
  setChatImageMainWindow(window);
  setCustomSfxMainWindow(window);
  setAutoUpdateMainWindow(window);
  setScreenShareMainWindow(window);
  setIdleMainWindow(window);
  setSettingsMainWindow(window);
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
  configureChatImageCache();
  configureCustomSfx();
  configureAutoUpdate();
  configureIdle();
  configureSettingsIo();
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
  destroyImageWrites();
  // Fire-and-forget: will-quit can't await, and the OS reclaims the port on
  // exit regardless. This just closes peers cleanly when there's time.
  void stopLocalSignaling();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
