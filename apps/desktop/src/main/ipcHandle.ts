import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { InvokeArgs, InvokeChannel, InvokeResult } from '../ipc/channels';

/**
 * Register the main-side half of one invoke channel. The counterpart to
 * preload's `invoke()`: both read InvokeChannels, so the two halves cannot drift
 * apart silently the way independently-asserted string literals could.
 */
export function handleInvoke<C extends InvokeChannel>(
  channel: C,
  handler: (
    event: IpcMainInvokeEvent,
    ...args: InvokeArgs<C>
  ) => InvokeResult<C> | Promise<InvokeResult<C>>,
): void {
  ipcMain.handle(channel, (event, ...args) =>
    handler(event, ...(args as InvokeArgs<C>)),
  );
}
