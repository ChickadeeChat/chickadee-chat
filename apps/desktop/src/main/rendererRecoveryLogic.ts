import type { RenderProcessGoneDetails } from 'electron';

/** A renderer that dies this soon after a recovery reload is crashing in a loop. */
export const CRASH_LOOP_MS = 60_000;

/**
 * What to do once the window's renderer is gone. The window is frameless, so a
 * dead renderer leaves no title bar or controls to act on: anything but a clean
 * exit reloads, unless the last recovery's reload died within CRASH_LOOP_MS,
 * when the user is asked rather than reloaded forever.
 */
export function rendererRecovery(
  reason: RenderProcessGoneDetails['reason'],
  now: number,
  lastReloadAt: number | null,
): 'none' | 'reload' | 'ask' {
  if (reason === 'clean-exit') return 'none';
  return lastReloadAt !== null && now - lastReloadAt < CRASH_LOOP_MS ? 'ask' : 'reload';
}
