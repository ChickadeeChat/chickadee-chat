import { dirname } from 'node:path';
import { realpathSync } from 'node:fs';
import { app } from 'electron';

/** Folders that belong to Windows or to apps, this app's install folder included. */
export function machineFolders(): { appData: string[]; userData: string; systemRoots: string[]; install: string } {
  const env = process.env;
  return {
    appData: [app.getPath('appData'), env.LOCALAPPDATA ?? ''],
    userData: app.getPath('userData'),
    systemRoots: [env.SystemRoot, env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramData].map((dir) => dir ?? ''),
    install: dirname(app.getPath('exe')),
  };
}

/** Native, to match the `realpath` the share root check uses; a path that does not resolve stands for itself. */
export function realPathOf(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * Judges a path as written and where it really leads (a junction can point anywhere), the second time
 * against the folders resolved too. The written verdict is returned when both allow, so its extras survive.
 */
export function judgeWhereItLeads<F extends { [K in keyof F]: string | string[] }, V extends { ok: boolean }>(
  path: string,
  folders: F,
  rule: (path: string, folders: F) => V,
): V {
  const written = rule(path, folders);
  if (!written.ok) return written;
  // the folders resolved too: realpath expands an 8.3 short name the folder list may still hold (CI's RUNNER~1)
  const resolved = Object.fromEntries(
    Object.entries(folders as Record<string, string | string[]>).map(([key, value]) => [
      key,
      typeof value === 'string' ? realPathOf(value) : value.map(realPathOf),
    ]),
  ) as F;
  const real = rule(realPathOf(path), resolved);
  return real.ok ? written : real;
}
