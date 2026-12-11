import { STAGE_WINDOW_NAME } from '@chickadee/shared';
import { BrowserWindow, nativeTheme, screen, type BrowserWindowConstructorOptions, type HandlerDetails, type Rectangle } from 'electron';
import { handleBeforeInput } from './hotkeys';
import { handleSend } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
import { getSettings, saveSettings } from './settings';
import { resolveStartupBounds, windowBackground } from './windowSize';

/** Window px: the stage window holds no layout, so UI Scale does not grow it. */
const STAGE_MIN = [320, 224] as const;
const STAGE_DEFAULT = { width: 960, height: 584 };

let stage: BrowserWindow | null = null;
let aspect = 0;

/** The stage window's options when `window.open` asks for it and none is open, else null. */
export function stageWindowOptions({ url, frameName }: Pick<HandlerDetails, 'url' | 'frameName'>): BrowserWindowConstructorOptions | null {
  if (stage || url !== 'about:blank' || frameName !== STAGE_WINDOW_NAME) return null;
  const { rememberWindowBounds, stageWindowBounds, theme } = getSettings();
  const bounds = rememberWindowBounds
    ? resolveStartupBounds(stageWindowBounds, screen.getAllDisplays().map((d) => d.workArea), STAGE_MIN, 1)
    : null;
  return {
    ...(bounds ?? STAGE_DEFAULT),
    minWidth: STAGE_MIN[0],
    minHeight: STAGE_MIN[1],
    // Shown inactive by attachStageWindow: one the setting opens must not take the keyboard from a game.
    show: false,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: windowBackground(theme, nativeTheme.shouldUseDarkColors),
    title: 'Stage · Chickadee Chat',
  };
}

/** Takes the window `stageWindowOptions` allowed: tells the renderer its state, and saves its rect on close. */
export function attachStageWindow(child: BrowserWindow): void {
  stage = child;
  child.showInactive();
  // As in the main window: a file dropped on it would otherwise navigate it to file://.
  child.webContents.on('will-navigate', (e) => e.preventDefault());
  child.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F11' || (input.key === 'Escape' && child.isFullScreen()))) {
      e.preventDefault();
      child.setFullScreen(!child.isFullScreen());
    }
    handleBeforeInput(input);
  });
  const send = (): void => pushToRenderer('chickadee:stage-window', { visible: !child.isMinimized(), fullScreen: child.isFullScreen() });
  child.on('minimize', send);
  child.on('restore', send);
  child.on('enter-full-screen', send);
  child.on('leave-full-screen', send);
  child.on('close', () => {
    // A minimized rect isn't a real position, as in captureBounds.
    if (getSettings().rememberWindowBounds && !child.isMinimized()) saveSettings({ stageWindowBounds: child.getNormalBounds() });
  });
  child.on('closed', () => {
    stage = null;
    aspect = 0;
    pushToRenderer('chickadee:stage-window', null);
  });
}

/** `bounds` reshaped to `ratio` by its height, at the same top-left and width where the height allows. */
export function fitToAspect({ x, y, width }: Rectangle, ratio: number, maxHeight: number): Rectangle {
  const height = Math.min(Math.max(Math.round(width / ratio), STAGE_MIN[1]), maxHeight);
  return { x, y, width: Math.round(height * ratio), height };
}

/** The renderer that drew it is gone (a reload, the main window closing). */
export function closeStageWindow(): void {
  stage?.close();
}

/** The stage window's title bar sends from the main window: the opener renders it. */
export function registerStageWindowControls(): void {
  handleSend('chickadee:stage-window-control', (_e, action) => {
    if (!stage) return;
    if (action === 'minimize') stage.minimize();
    else if (action === 'maximize') {
      if (stage.isMaximized()) stage.unmaximize();
      else stage.maximize();
    } else stage.setFullScreen(!stage.isFullScreen());
  });
  handleSend('chickadee:stage-window-aspect', (_e, ratio) => {
    if (!stage || !Number.isFinite(ratio) || ratio < 0 || ratio === aspect) return;
    aspect = ratio;
    stage.setAspectRatio(ratio);
    if (!ratio || stage.isMaximized() || stage.isFullScreen()) return;
    const bounds = stage.getBounds();
    stage.setBounds(fitToAspect(bounds, ratio, screen.getDisplayMatching(bounds).workArea.height));
  });
}
