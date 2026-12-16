import { app, dialog, shell, type BrowserWindow } from 'electron';
import { getSettings } from './settings';
import { handleBeforeInput, stopHotkeys } from './hotkeys';
import { showHostTray } from './tray';
import { releaseScreenShare } from './screenShare';
import { releaseFileSaves } from './fileTransfer';
import { closeSharedFolderHandles } from './sharedFolder';
import { abortClipWrites } from './soundboardLibrary';
import { abortChatImageWrites } from './chatImageCache';
import { isHosting, releaseServedRecords } from './localSignaling';
import { showNotification } from './notifications';
import { stopSpeechHost } from './speech';
import { resumeUnattendedUpdate } from './autoUpdate';
import { takeStoreNotices } from './jsonStore';
import { rendererRecovery } from './rendererRecoveryLogic';
import { oneDialogAtATime, pushToRenderer, revealMainWindow, setMainWindow } from './mainWindow';
import { attachWindowGeometry } from './windowManager';
import { attachStageWindow, closeStageWindow, stageWindowOptions } from './stageWindow';
import { closeAction } from './windowLifecycleLogic';

// Lets the close-to-tray handler distinguish a real quit from an 'X' click.
let isQuitting = false;
let hostNoticeShown = false;

/** What a new document, a crashed renderer awaiting its prompt, and a window that is gone leave open in main. */
function releaseRendererHolds(): void {
  closeStageWindow();
  closeSharedFolderHandles();
  void releaseScreenShare();
  void releaseFileSaves();
  void abortChatImageWrites();
  void abortClipWrites();
}

export function attachMainWindow(window: BrowserWindow, { minimize }: { minimize: boolean }): void {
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
  window.webContents.on('unresponsive', () => {
    console.warn('[window] renderer unresponsive');
    // Settles only once JavaScript runs: an unresponsive line with no stack after it means the renderer was blocked outside JavaScript.
    void window.webContents.mainFrame.collectJavaScriptCallStack().then(
      (stack) => {
        if (stack) console.warn(`[window] hung renderer stack: ${stack.trim().replace(/\n\s*/g, ' | ')}`);
      },
      () => {},
    );
  });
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
    // A reload's did-navigate releases these too, but the prompt can wait for minutes with the capture still running.
    releaseRendererHolds();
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

export function markQuitting(): void {
  isQuitting = true;
}
