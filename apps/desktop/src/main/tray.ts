import { Menu, nativeImage, Tray, app } from 'electron';
import { handleInvoke } from './ipcHandle';
import { pushToRenderer, revealMainWindow } from './mainWindow';

let tray: Tray | null = null;
let trayRoom: string | null = null;

function rebuildTrayMenu(): void {
  if (!tray) return;
  tray.setToolTip(trayRoom ? `Chickadee — ${trayRoom}` : 'Chickadee Chat');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Show Chickadee',
        click: revealMainWindow,
      },
      { label: trayRoom ? `Room: ${trayRoom}` : 'Not in a room', enabled: false },
      { type: 'separator' },
      { label: 'Toggle mic', click: () => pushToRenderer('chickadee:tray-mute') },
      { label: 'Toggle deafen', click: () => pushToRenderer('chickadee:tray-deafen') },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]),
  );
}

export function configureTray(): void {
  handleInvoke('chickadee:set-tray-icon', (_e, dataUrl: string) => {
    const image = nativeImage.createFromDataURL(dataUrl);
    if (tray) tray.setImage(image);
    else {
      tray = new Tray(image);
      rebuildTrayMenu();
      tray.on('click', revealMainWindow);
      tray.on('double-click', revealMainWindow);
    }
  });
  handleInvoke('chickadee:set-tray-room', (_e, label: string | null) => {
    trayRoom = label;
    rebuildTrayMenu();
  });
}

export function destroyTray(): void {
  tray?.destroy();
  tray = null;
}
