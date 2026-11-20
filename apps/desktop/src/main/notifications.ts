import { randomUUID } from 'node:crypto';
import { Notification } from 'electron';
import type { SendArgs } from '../ipc/channels';
import { handleSend } from './ipcHandle';
import { pushToRenderer, revealMainWindow } from './mainWindow';

/** Held until dismissed or used: an unreferenced Notification is collected and its click is lost. */
const live = new Map<string, Notification>();

export function showNotification({ id: named, title, body, actions }: SendArgs<'chickadee:notify'>[0]): Notification {
  const id = named ?? randomUUID();
  live.get(id)?.close();
  const toast = new Notification({ title, body, actions: actions?.map((text) => ({ type: 'button', text })) });
  // Windows only dismisses a clicked toast; bringing the app forward is ours to do.
  toast.on('click', () => {
    live.delete(id);
    revealMainWindow();
  });
  // Windows delivers one button press twice (measured on Electron 45): only the first counts.
  toast.on('action', ({ actionIndex }) => {
    if (live.get(id) !== toast) return;
    live.delete(id);
    pushToRenderer('chickadee:notify-action', id, actionIndex);
  });
  toast.on('close', ({ reason }) => {
    // A timeout moves it to Action Center, where a press or a withdrawal must still reach it; only a named toast has an owner to end it.
    if (named && reason === 'timedOut') return;
    if (live.get(id) === toast) live.delete(id);
  });
  live.set(id, toast);
  toast.show();
  return toast;
}

export function registerNotifications(): void {
  handleSend('chickadee:notify', (_e, payload) => showNotification(payload));
  handleSend('chickadee:notify-close', (_e, id) => {
    live.get(id)?.close();
    live.delete(id);
  });
}
