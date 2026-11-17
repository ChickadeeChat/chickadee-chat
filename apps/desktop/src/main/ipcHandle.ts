import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { InvokeArgs, InvokeChannel, InvokeResult, SendArgs, SendChannel } from '../ipc/channels';
import { getMainWindow } from './mainWindow';

const refused = new Set<string>();

/** The preload runs only in the main window's top frame, so a message from anywhere else is not ours. */
function fromMainWindow(event: IpcMainEvent | IpcMainInvokeEvent, channel: string): boolean {
  if (event.sender === getMainWindow()?.webContents && event.senderFrame?.parent === null) return true;
  if (!refused.has(channel)) {
    refused.add(channel);
    console.warn(`[ipc] refused ${channel}`);
  }
  return false;
}

/**
 * Register the main-side half of one invoke channel. The counterpart to
 * preload's `invoker()`: both read InvokeChannels, so the two halves cannot drift
 * apart silently the way independently-asserted string literals could.
 */
export function handleInvoke<C extends InvokeChannel>(
  channel: C,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: InvokeArgs<C>
  ) => InvokeResult<C> | Promise<InvokeResult<C>>,
): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromMainWindow(event, channel)) throw new Error('refused');
    return handler(event, ...(args as InvokeArgs<C>));
  });
}

/** The main-side half of one send channel; a `sendSync` one answers by setting `event.returnValue`. */
export function handleSend<C extends SendChannel>(
  channel: C,
  handler: (event: IpcMainEvent, ...args: SendArgs<C>) => void,
): void {
  ipcMain.on(channel, (event, ...args) => {
    if (fromMainWindow(event, channel)) handler(event, ...(args as SendArgs<C>));
  });
}
