import { app } from 'electron';
import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';

const SCHEME = 'chickadee-chat';
/** Far past a code naming every server it may (13), so only junk is dropped. */
const MAX_LINK = 4096;

let pending: string | null = null;

/** The invite link in a launch's argv, or null. The renderer parses it: main only finds and bounds it. */
export const inviteLinkIn = (argv: readonly string[]): string | null =>
  argv.find((arg) => arg.toLowerCase().startsWith(`${SCHEME}:`) && arg.length <= MAX_LINK) ?? null;

/** True when this launch was opened with an invite link. */
export function configureInviteLinks(): boolean {
  // Every packaged launch, so a moved install takes the scheme with it; a dev build would register bare electron.exe.
  if (app.isPackaged) app.setAsDefaultProtocolClient(SCHEME);
  pending = inviteLinkIn(process.argv);
  handleInvoke('chickadee:take-invite-link', () => {
    const link = pending;
    pending = null;
    return link;
  });
  return pending !== null;
}

/** A second launch's link: held for a window still loading, and announced to one already up. */
export function receiveInviteLink(argv: readonly string[]): void {
  const link = inviteLinkIn(argv);
  if (!link) return;
  pending = link;
  pushToRenderer('chickadee:invite-link');
}
