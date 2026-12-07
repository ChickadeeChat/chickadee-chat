import { Menu, nativeImage, nativeTheme, Tray, app, type NativeImage } from 'electron';
import type { ThumbarIcons } from '../ipc/channels';
import { handleInvoke } from './ipcHandle';
import { getMainWindow, pushToRenderer } from './mainWindow';

let tray: Tray | null = null;
let trayRoom: string | null = null;
let trayMuted = false;
let trayDeafened = false;
let statusLine = 'Nothing to host';
let open: () => void = () => {};
let thumbarIcons: ThumbarIcons | null = null;
let logo: NativeImage | null = null;

const inkedGlyphs = (): ThumbarIcons['dark'] | undefined => thumbarIcons?.[nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 'dark' : 'light'];

/** Mute and Deafen on the taskbar thumbnail while in a room; Windows has no checked state, so the glyph swaps. */
function applyThumbar(): void {
  const win = getMainWindow();
  if (!win || process.platform !== 'win32') return;
  const icons = inkedGlyphs();
  const icon = (url: string): NativeImage => nativeImage.createFromDataURL(url);
  win.setThumbarButtons(
    icons && trayRoom
      ? [
          { icon: icon(trayMuted ? icons.micOff : icons.mic), tooltip: trayMuted ? 'Unmute' : 'Mute', click: () => pushToRenderer('chickadee:tray-mute') },
          { icon: icon(trayDeafened ? icons.headphoneOff : icons.headphones), tooltip: trayDeafened ? 'Undeafen' : 'Deafen', click: () => pushToRenderer('chickadee:tray-deafen') },
        ]
      : [],
  );
}

/** In a room the crossed mic wins over the crossed headphones: deafen leaves the mic open, so only mute says nobody hears you. */
function applyTrayImage(): void {
  const icons = getMainWindow() && trayRoom ? inkedGlyphs() : undefined;
  const glyph = trayMuted ? icons?.micOff : trayDeafened ? icons?.headphoneOff : undefined;
  const image = glyph ? nativeImage.createFromDataURL(glyph) : logo;
  if (tray && image) tray.setImage(image);
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  if (!getMainWindow()) {
    tray.setToolTip('Chickadee Chat');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: statusLine, enabled: false },
        { type: 'separator' },
        { label: 'Open Chickadee', click: open },
        { label: 'Quit', click: () => app.quit() },
      ]),
    );
    return;
  }
  const voice = [trayMuted && 'Muted', trayDeafened && 'Deafened'].filter(Boolean);
  tray.setToolTip([trayRoom ? `Chickadee · ${trayRoom}` : 'Chickadee Chat', ...voice].join(' · '));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Show Chickadee',
        click: open,
      },
      { label: trayRoom ? `Room: ${trayRoom}` : 'Not in a room', enabled: false },
      { type: 'separator' },
      { label: 'Mute', type: 'checkbox', checked: trayMuted, click: () => pushToRenderer('chickadee:tray-mute') },
      { label: 'Deafen', type: 'checkbox', checked: trayDeafened, click: () => pushToRenderer('chickadee:tray-deafen') },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
}

function makeTray(image: NativeImage): void {
  tray = new Tray(image);
  rebuildTrayMenu();
  tray.on('click', open);
  tray.on('double-click', open);
}

/** `openWindow` is passed in because index.ts owns window creation and this module must not import it. */
export function configureTray(openWindow: () => void): void {
  open = openWindow;
  nativeTheme.on('updated', () => {
    applyThumbar();
    applyTrayImage();
  });
  handleInvoke('chickadee:set-tray-icon', (_e, dataUrl: string, thumbar: ThumbarIcons) => {
    thumbarIcons = thumbar;
    applyThumbar();
    logo = nativeImage.createFromDataURL(dataUrl);
    if (tray) rebuildTrayMenu();
    else makeTray(logo);
    applyTrayImage();
  });
  handleInvoke('chickadee:set-tray-state', (_e, state) => {
    trayRoom = typeof state?.room === 'string' ? state.room : null;
    trayMuted = state?.muted === true;
    trayDeafened = state?.deafened === true;
    rebuildTrayMenu();
    applyThumbar();
    applyTrayImage();
  });
}

/** The tray while no window exists, or its windowless menu again once the window is gone. */
export async function showHostTray(): Promise<void> {
  if (!tray) {
    // resources/icon.ico is not packaged, so the exe's own icon is the one there is.
    const image = await app.getFileIcon(process.execPath);
    if (!tray) makeTray(image);
  }
  rebuildTrayMenu();
  applyTrayImage();
}

export function setTrayStatus(line: string): void {
  statusLine = line;
  rebuildTrayMenu();
}

export function destroyTray(): void {
  tray?.destroy();
  tray = null;
}
