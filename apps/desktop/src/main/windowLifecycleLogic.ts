/** The launch args that mean nobody is at the keyboard: the login item's, and the installer's relaunch after an update. */
export const BACKGROUND_ARGS = ['--background', '--updated'];

/** A manual launch always opens the window; only a background one under host-only stays without. */
export const startsWindowless = ({ hostOnly, argv }: { hostOnly: boolean; argv: string[] }): boolean =>
  hostOnly && argv.some((arg) => BACKGROUND_ARGS.includes(arg));

/** `close` lets the window be destroyed; `hide` keeps it alive in the tray. Host-only destroys it, so only hosting is left running. */
export function closeAction({ quitting, hostOnly, closeToTray, hosting }: { quitting: boolean; hostOnly: boolean; closeToTray: boolean; hosting: boolean }): 'close' | 'hide' {
  if (quitting || hostOnly) return 'close';
  return closeToTray || hosting ? 'hide' : 'close';
}
