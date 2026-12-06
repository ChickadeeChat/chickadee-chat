import { randomUUID } from 'node:crypto';
import { Notification } from 'electron';
import type { SendArgs } from '../ipc/channels';
import { handleSend } from './ipcHandle';
import { pushToRenderer, revealMainWindow } from './mainWindow';

/** Held until dismissed or used: an unreferenced Notification is collected and its click is lost. */
const live = new Map<string, Notification>();

export function showNotification({ id: named, title, body, actions, reply, silent }: SendArgs<'chickadee:notify'>[0]): Notification {
  const id = named ?? randomUUID();
  live.get(id)?.close();
  const toast = new Notification({
    title,
    body,
    silent,
    actions: actions?.map((text) => ({ type: 'button', text })),
    ...(reply !== undefined && { hasReply: true, replyPlaceholder: reply }),
  });
  // Windows delivers one button press twice (measured on Electron 45): only a toast's first use counts.
  const use = (): boolean => {
    if (live.get(id) !== toast) return false;
    live.delete(id);
    return true;
  };
  // Windows only dismisses a clicked toast; bringing the app forward is ours to do.
  toast.on('click', () => {
    revealMainWindow();
    if (use() && named) pushToRenderer('chickadee:notify-action', id, 'click');
  });
  toast.on('action', ({ actionIndex }) => {
    if (use()) pushToRenderer('chickadee:notify-action', id, actionIndex);
  });
  // No reveal: a reply is answered from the toast, so whatever is in front stays there.
  toast.on('reply', ({ reply: text }) => {
    if (use()) pushToRenderer('chickadee:notify-action', id, { reply: text });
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
