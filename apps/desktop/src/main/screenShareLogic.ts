/** Split from screenShare.ts so screenShare's native-module import never has to load on the vitest/Linux CI side. */

/** "window:<hwnd>:<flag>" on Windows. null for a screen source (no owning window) or a malformed id. */
export function parseHwndFromWindowSourceId(sourceId: string): number | null {
  const match = /^window:(\d+):/.exec(sourceId);
  if (!match) return null;
  const hwnd = Number(match[1]);
  return Number.isFinite(hwnd) ? hwnd : null;
}
