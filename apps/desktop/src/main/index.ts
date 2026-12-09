import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  Menu,
  nativeImage,
  net,
  powerMonitor,
  protocol,
  session,
  shell,
} from 'electron';
import { type PersistedSettings } from '@chickadee/shared';
import { configureReports, logLostLock, startDiagnostics, stopDiagnostics, writeRendererLines } from './diagnostics';
import { configureCommunityServers } from './communityServers';
import { loadSettings, saveSettings, getSettings, configureSettingsIo, flushSettings, knownSettings } from './settings';
import { loadDotEnv, buildConfig } from './config';
import { registerHotkeys, handleBeforeInput, stopHotkeys } from './hotkeys';
import { configureTray, destroyTray, showHostTray } from './tray';
import { configureInviteLinks, receiveInviteLink } from './inviteLink';
import { configureScreenShare, releaseScreenShare } from './screenShare';
import { configurePlaying } from './playing';
import { configureFileTransfer, releaseFileSaves } from './fileTransfer';
import {
  closeSharedFolderHandles,
  configureSharedFolder,
  onSharedFolderSettingsChanged,
  touchesSharedFolder,
} from './sharedFolder';
import { abortClipWrites, configureSoundboard } from './soundboardLibrary';
import { configureChatHistory, flushChatHistory } from './chatHistory';
import { abortChatImageWrites, configureChatImageCache } from './chatImageCache';
import { isHosting, reconcileHosting, registerLocalSignalingIpc, releaseBeforeQuit, releaseServedRecords, resumeHosting, stopLocalSignaling, touchesHosting } from './localSignaling';
import { registerNotifications, showNotification } from './notifications';
import { configureCustomSfx } from './customSfx';
import { configureTranscode } from './soundboardTranscode';
import { configureTts } from './tts';
import { configureSpeech, stopSpeechHost } from './speech';
import { configureAutoUpdate, resumeUnattendedUpdate } from './autoUpdate';
import { configureIdle, setIdleThreshold } from './idle';
import { handleInvoke, handleSend } from './ipcHandle';
import { takeStoreNotices } from './jsonStore';
import { rendererFile } from './rendererProtocolLogic';
import { rendererRecovery } from './rendererRecoveryLogic';
import { certificateAllowed } from './hostTlsLogic';
import { getMainWindow, oneDialogAtATime, pushToRenderer, revealMainWindow, setMainWindow } from './mainWindow';
import { applyUiScale, attachWindowGeometry, registerWindowControls, resolveInitialWindow } from './windowManager';
import { attachStageWindow, closeStageWindow, registerStageWindowControls, stageWindowOptions } from './stageWindow';
import { WINDOW_BACKGROUND } from './windowSize';
import { closeAction, startsWindowless } from './windowLifecycleLogic';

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
// theme.css's `-webkit-font-smoothing: antialiased` does NOT do this; that
// property is macOS-only and a no-op on Windows. Must precede app.whenReady().
app.commandLine.appendSwitch('disable-lcd-text');

// No fuse covers these and `devTools: false` leaves the port open: an outside process could attach and run code beside the bridge.
if (app.isPackaged) {
  app.commandLine.removeSwitch('remote-debugging-port');
  app.commandLine.removeSwitch('remote-debugging-pipe');
}

const RENDERER_ROOT = join(__dirname, '../renderer');

// Serves the content-addressed chat image cache to <img src>. A scheme
// registered after the session exists is SILENTLY ignored, so like the switch
// above this must precede app.whenReady().
//
// corsEnabled is NOT optional here, and its absence fails in a way that looks
// like a broken file: chat images set crossOrigin="anonymous" (so "Copy image"
// can draw them into a canvas untainted), which makes every fetch a CORS
// request, and a scheme without this privilege refuses those no matter what
// Access-Control-Allow-Origin the handler returns. An <img> WITHOUT
// crossOrigin, the composer's attachment chip, keeps working throughout,
// which is what makes it read as "only the big image is broken".
//
// `chickadee` is the UI's own origin; codeCache keeps V8's compiled-code cache, which needs standard.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'chickadee-img',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
  { scheme: 'chickadee', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

loadDotEnv();

// Without it, double-clicking again because nothing appeared to happen (see the
// 'ready-to-show' fallback below) silently spawns a second, independently-hidden
// instance. Scoped to userData, so the per-slot dev workflow is unaffected.
// Quitting before ready is asynchronous and this module runs on, so a second launch skips
// all startup: its cache sweeps would delete the running copy's in-flight files.
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) {
  logLostLock();
  app.quit();
} else {
  // Diagnostics first, so the log holds a settings file that cannot be read.
  startDiagnostics();
  // Loaded before ready because the switch below must precede app.whenReady().
  loadSettings();
  if (!getSettings().hardwareAcceleration) app.disableHardwareAcceleration();
}

// Deny-by-default: anything not listed is refused, so a new renderer API that
// needs permission fails SILENTLY until it is added here. Web MIDI asks for
// 'midiSysex' even at { sysex: false }, so the soundboard pads need BOTH: 'midi'
// alone rejects requestMIDIAccess.
const GRANTED_PERMISSIONS = new Set(['media', 'display-capture', 'midi', 'midiSysex']);

function configureMediaPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(GRANTED_PERMISSIONS.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    GRANTED_PERMISSIONS.has(permission),
  );
}

// Lets the close-to-tray handler distinguish a real quit from an 'X' click.
let isQuitting = false;
let hostNoticeShown = false;

// The args make a login-item launch a background one: with host-only it opens no window.
const LOGIN_ITEM_ARGS = ['--background'];

/** What a new document, and a window that is gone, both leave open in main. */
function releaseRendererHolds(): void {
  closeStageWindow();
  closeSharedFolderHandles();
  void releaseScreenShare();
  void releaseFileSaves();
  void abortChatImageWrites();
  void abortClipWrites();
}

/** A tray open is never minimized, whatever `startMinimized` says. */
function createWindow({ minimize = getSettings().startMinimized }: { minimize?: boolean } = {}): void {
  const config = buildConfig();

  const { startCompact, bounds, minWidth, minHeight, maxWidth, restoreMaximized } = resolveInitialWindow();

  const window = new BrowserWindow({
    ...bounds,
    minWidth,
    minHeight,
    maxWidth,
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
      // is essential: a wrong extension leaves window.chickadee undefined.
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
  setMainWindow(window);

  // Before the window is shown, so there is no unmaximized flash. Skipped in
  // compact mode, which is constructed non-maximizable.
  if (restoreMaximized && !startCompact) {
    window.maximize();
  }

  // Minimize, never hide: the Tray is created lazily on the renderer's first
  // set-tray-icon, so a window hidden this early would have nothing to come back
  // from: minimizing leaves the taskbar button. Applies to every window that opens,
  // boot-launch and manual alike; a background launch under host-only opens none.
  const initialReveal = (): void => {
    if (window.isDestroyed()) return;
    if (minimize) {
      window.showInactive();
      window.minimize();
      return;
    }
    revealMainWindow();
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
  // enough: a window on a 2nd monitor is unfocused but visible and must keep
  // decoding, and document.hidden doesn't flip on minimize.
  const sendVisibility = (): void => {
    if (window.isDestroyed()) return;
    const visible = !window.isMinimized() && window.isVisible();
    pushToRenderer('chickadee:window-visibility', visible);
  };
  window.on('minimize', sendVisibility);
  window.on('restore', sendVisibility);
  window.on('hide', sendVisibility);
  window.on('show', sendVisibility);

  // Hiding rather than closing keeps voice connected, and a hosted Space joinable, in the background.
  window.on('close', (e) => {
    const tray = getSettings().closeBehavior === 'tray';
    if (closeAction({ quitting: isQuitting, hostOnly: getSettings().hostOnly, closeToTray: tray, hosting: isHosting() }) === 'close') return;
    e.preventDefault();
    window.hide();
    if (!tray && !hostNoticeShown) {
      hostNoticeShown = true;
      showNotification({ title: 'Still hosting your Space', body: 'Quit from the tray icon.' });
    }
  });

  // These are otherwise silent.
  window.webContents.on('preload-error', (_e, preloadPath, error) => {
    console.error('preload-error', preloadPath, error);
  });
  window.webContents.on('unresponsive', () => console.warn('[window] renderer unresponsive'));
  window.webContents.on('responsive', () => console.info('[window] renderer responsive again'));

  let lastReloadAt: number | null = null;
  const reload = (): void => {
    lastReloadAt = Date.now();
    window.reload();
  };
  window.webContents.on('render-process-gone', (_e, { reason }) => {
    // A dead renderer saves nothing: main writes the records until a reload claims them.
    releaseServedRecords();
    if (isQuitting || window.isDestroyed()) return;
    const action = rendererRecovery(reason, Date.now(), lastReloadAt);
    if (action === 'reload') reload();
    if (action !== 'ask') return;
    revealMainWindow();
    void oneDialogAtATime(() =>
      dialog.showMessageBox(window, {
        type: 'error',
        title: 'Chickadee Chat',
        message: 'Chickadee keeps crashing',
        detail: 'Reload to try again, or quit and restart it later.',
        buttons: ['Reload', 'Quit'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }),
    ).then(({ response }) => {
      if (window.isDestroyed()) return;
      if (response === 0) reload();
      else app.quit();
    });
  });

  // The global keyboard hook doesn't fire while Chromium is the active window,
  // so this covers the in-focus case. Each binding's held flag makes the two
  // sources one edge per physical press.
  window.webContents.on('before-input-event', (_event, input) => {
    handleBeforeInput(input);
  });

  // Only here does a right-click carry the misspelling under it; TextInputMenuHost opens its menu on this.
  window.webContents.on('context-menu', (_e, p) => {
    pushToRenderer('chickadee:context-menu', p.misspelledWord, p.dictionarySuggestions.slice(0, 5));
  });

  // A new document (a reload, a crash recovery) knows nothing the last one left open here.
  // Not did-start-loading: it also fires on a hash change, an iframe and a navigation will-navigate blocks (measured).
  window.webContents.on('did-navigate', releaseRendererHolds);
  window.webContents.on('did-navigate', releaseServedRecords);

  // Scheme-allowlisted because shell.openExternal hands the URL to the OS, which
  // would otherwise launch anything it knows how to handle (file://, smb://,
  // ms-msdt:, ...). Chat linkification means PEER-CONTROLLED URLs reach here, so
  // this is layer 3 of 3: lib/chatText.ts only mints http(s) candidates and
  // sanitizeExternalUrl re-checks before an <a href> exists. Layer 2 is not
  // redundant: an in-page javascript:/data: href is executed by Chromium in the
  // renderer and never reaches this handler at all.
  window.webContents.setWindowOpenHandler((details) => {
    const stage = stageWindowOptions(details);
    if (stage) return { action: 'allow', overrideBrowserWindowOptions: stage };
    const { url } = details;
    let protocol: string;
    try {
      protocol = new URL(url).protocol;
    } catch {
      return { action: 'deny' }; // unparseable, never hand it to the OS
    }
    if (protocol === 'https:' || protocol === 'http:') {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  window.webContents.on('did-create-window', attachStageWindow);

  // The app never navigates after load (programmatic loadURL/loadFile don't emit
  // this). Blocks a stray OS file drop navigating to file://, under the
  // renderer's own dragover/drop preventDefault.
  window.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  // Dev only: packaged, the user's environment or the .env beside the exe could hand any page the preload bridge.
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    void window.loadURL(process.env['ELECTRON_RENDERER_URL']);
  } else {
    void window.loadURL('chickadee://app/index.html');
  }

  window.on('closed', () => {
    clearTimeout(readyToShowFallback);
    setMainWindow(null);
    // Every mode, a quit included: will-quit writes the settings file only after every window has closed.
    releaseServedRecords();
    if (isQuitting || !getSettings().hostOnly) return;
    // Only hosting is left: nothing here may keep holding what the window held.
    releaseRendererHolds();
    // The next window's set-keybinds starts the hook again (updateHookState).
    stopHotkeys();
    void stopSpeechHost();
    void showHostTray();
    resumeUnattendedUpdate();
  });

  // On the first show, so the box sits over the window it belongs to.
  const notices = takeStoreNotices();
  if (notices.length > 0) {
    window.once('show', () => {
      void oneDialogAtATime(() => dialog.showMessageBox(window, { type: 'warning', title: 'Chickadee Chat', message: notices.join('\n\n') }));
    });
  }
}

app.on('render-process-gone', (_e, _wc, details) => {
  console.error('render-process-gone', details);
});

/** The tray and a second launch both come here: the window if there is one, else a full one, never minimized. */
function openWindow(): void {
  if (getMainWindow()) {
    revealMainWindow();
    return;
  }
  if (!app.isReady()) return;
  createWindow({ minimize: false });
}

app.on('second-instance', (_e, argv) => {
  receiveInviteLink(argv);
  openWindow();
});

// Fires only after Chromium's own verification failed, so public servers never reach it.
app.on('certificate-error', (event, _webContents, url, _error, certificate, callback) => {
  if (!certificateAllowed(url, certificate.fingerprint)) return;
  event.preventDefault();
  callback(true);
});

app.whenReady().then(() => {
  if (!primaryInstance) return;
  // Must match the electron-builder appId; dev takes its exe path, since Windows sends a click on a toast carrying the appId to the installed copy.
  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? 'com.chickadee.chat' : process.execPath);

  // Reconcile OS-level prefs with the persisted settings on launch.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: getSettings().launchOnStartup, args: LOGIN_ITEM_ARGS });

  // Electron's default menu binds Ctrl+R (a renderer reload drops the call) and
  // zoom keys that bypass UI Scale. Dev keeps it for reload and DevTools.
  if (app.isPackaged) Menu.setApplicationMenu(null);

  // Synchronous settings handoff to the preload (replaces passing settings via argv,
  // which has a length limit the base64 avatar could overflow). Registered before
  // createWindow() so the preload's sendSync always has a loaded value to return.
  handleSend('chickadee:get-settings', (e) => {
    e.returnValue = getSettings();
  });
  handleSend('chickadee:log', (_e, lines) => writeRendererLines(lines));
  handleInvoke('chickadee:save-settings', (_e, raw: Partial<PersistedSettings>) => {
    const partial = knownSettings(raw);
    saveSettings(partial);
    const win = getMainWindow();
    // Applied on the save every writer sends, so Reset and Import reach the OS too.
    if (partial.uiScale !== undefined && win) applyUiScale(win);
    if (partial.launchOnStartup !== undefined && app.isPackaged) app.setLoginItemSettings({ openAtLogin: partial.launchOnStartup, args: LOGIN_ITEM_ARGS });
    if (partial.alwaysOnTop !== undefined && win) win.setAlwaysOnTop(partial.alwaysOnTop);
    if (partial.autoAwayMinutes !== undefined) setIdleThreshold(partial.autoAwayMinutes);
    if (touchesSharedFolder(partial)) onSharedFolderSettingsChanged();
    if (touchesHosting(partial)) void reconcileHosting();
  });
  handleInvoke('chickadee:read-clipboard', () => clipboard.readText());
  handleInvoke('chickadee:write-clipboard', (_e, text: string) => {
    clipboard.writeText(text);
  });
  handleInvoke('chickadee:edit', (e, action, text) => {
    if (action === 'cut' || action === 'copy' || action === 'paste') e.sender[action]();
    else if (typeof text !== 'string') return;
    else if (action === 'replace-misspelling') e.sender.replaceMisspelling(text);
    else if (action === 'add-to-dictionary') e.sender.session.addWordToSpellCheckerDictionary(text);
  });
  handleInvoke('chickadee:relaunch', () => {
    app.relaunch();
    app.quit();
  });
  // extraFiles puts it beside the exe; a dev build has none, so the open fails quietly there.
  handleSend('chickadee:open-notices', () => void shell.openPath(join(dirname(app.getPath('exe')), 'THIRD_PARTY_NOTICES.txt')));
  handleInvoke('chickadee:set-badge', (_e, count: number, dataUrl: string | null) => {
    if (process.platform === 'darwin') {
      app.setBadgeCount(count);
    }
    const win = getMainWindow();
    if (process.platform === 'win32' && win) {
      if (count > 0 && dataUrl) {
        const image = nativeImage.createFromDataURL(dataUrl);
        win.setOverlayIcon(image, `${count} unread messages`);
      } else {
        win.setOverlayIcon(null, '');
      }
    }
  });

  configureMediaPermissions();
  configureScreenShare();
  configurePlaying();
  configureFileTransfer();
  configureSharedFolder();
  configureSoundboard();
  configureChatHistory();
  configureChatImageCache();
  protocol.handle('chickadee', (request) => {
    const file = rendererFile(request.url, RENDERER_ROOT);
    return file ? net.fetch(pathToFileURL(file).toString()) : new Response(null, { status: 404 });
  });
  configureCustomSfx();
  configureTranscode();
  configureTts();
  configureSpeech();
  configureAutoUpdate();
  configureIdle();
  configureSettingsIo();
  configureReports();
  configureCommunityServers();
  registerWindowControls();
  registerStageWindowControls();
  registerNotifications();
  registerLocalSignalingIpc();
  // Before the window, so a hosted Space's first join finds its server.
  void reconcileHosting();
  registerHotkeys();
  configureTray(openWindow);
  const invited = configureInviteLinks();
  powerMonitor.on('resume', resumeHosting);
  if (startsWindowless({ hostOnly: getSettings().hostOnly, argv: process.argv })) void showHostTray();
  // An invite link opens the join dialog, which a minimized window would hide.
  else createWindow(invited ? { minimize: false } : {});

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((err) => {
  console.error('Failed during app startup:', err);
});

app.on('before-quit', (event) => {
  isQuitting = true;
  releaseBeforeQuit(event, () => app.quit());
});

app.on('will-quit', () => {
  stopHotkeys();
  globalShortcut.unregisterAll();
  destroyTray();
  // A windowless host's last changes land before the file is written.
  releaseServedRecords();
  // Synchronous, so a session's last settings and messages survive a clean quit
  // rather than dying with their coalescing timers.
  flushSettings();
  flushChatHistory();
  stopDiagnostics();
  // Fire-and-forget: will-quit can't await, and the OS reclaims the port on
  // exit regardless. This just closes peers cleanly when there's time.
  void stopLocalSignaling();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !getSettings().hostOnly) app.quit();
});
