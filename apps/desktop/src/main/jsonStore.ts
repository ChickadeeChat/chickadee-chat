import { copyFileSync, existsSync, readFileSync, renameSync } from 'node:fs';
import { basename } from 'node:path';

/**
 * Loads a JSON store main keeps in userData. A file that exists but cannot be
 * read or parsed is set aside and the copy from the last good load restored,
 * because otherwise the store's next save would write defaults over the user's data.
 */

interface LoadedStore<T> {
  /** null: no file (a first run), or nothing usable. */
  value: T | null;
  /** The text `value` was parsed from. */
  raw: string | null;
  damaged: boolean;
  /** False when a damaged file could not be moved aside: it may be whole and only locked, so nothing may replace it this run. */
  writable: boolean;
}

type Found<T> = { value: T; raw: string; json: unknown } | { failure: string } | null;

const notices: string[] = [];

/** What went wrong at load, each once, for the window to say. */
export function takeStoreNotices(): string[] {
  return notices.splice(0);
}

/** Whether app version `a` is later than `b`, by major.minor.patch; a prerelease suffix is ignored. */
export function isLaterVersion(a: string, b: string): boolean {
  const parts = (version: string) => version.split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

/**
 * Copies a store a later build wrote (its `writtenBy`) aside once, before this build reads it: this build drops what
 * it does not know, and its next save would lose that for good, which is what a reinstalled older installer does.
 */
export function keepNewerAside(path: string, json: unknown, version: string, label: string): void {
  const writtenBy = typeof json === 'object' && json !== null ? (json as { writtenBy?: unknown }).writtenBy : undefined;
  if (typeof writtenBy !== 'string' || !isLaterVersion(writtenBy, version)) return;
  const aside = `${path}.newer-${writtenBy.replace(/[^0-9A-Za-z.-]/g, '')}`;
  if (existsSync(aside)) return;
  try {
    copyFileSync(path, aside);
  } catch {
    return;
  }
  notices.push(`Your ${label} came from a newer Chickadee (${writtenBy}). A copy is kept as ${basename(aside)}.`);
}

/** null when there is no file. A failure names only its kind: V8's JSON errors quote the text. */
function read<T>(path: string, parse: (raw: unknown) => T | null): Found<T> {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? null : { failure: code ?? 'read error' };
  }
  // A text editor's byte-order mark.
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  try {
    const json: unknown = JSON.parse(raw);
    const value = parse(json);
    return value === null ? { failure: 'unrecognized content' } : { value, raw, json };
  } catch (err) {
    return { failure: (err as Error).name };
  }
}

/**
 * `parse` returns null for content the store cannot use; `label` names the store to the user; `version` is this
 * build's, which every save records as `writtenBy`.
 */
export function loadJsonStore<T>(path: string, label: string, parse: (raw: unknown) => T | null, version: string): LoadedStore<T> {
  const bak = `${path}.bak`;
  const found = read(path, parse);
  if (found === null) return { value: null, raw: null, damaged: false, writable: true };
  if ('value' in found) {
    keepNewerAside(path, found.json, version, label);
    try {
      copyFileSync(path, bak);
    } catch {
      // The next good load copies it again.
    }
    return { value: found.value, raw: found.raw, damaged: false, writable: true };
  }

  const aside = `${path}.damaged-${new Date().toISOString().replace(/:/g, '-')}`;
  let writable = true;
  try {
    renameSync(path, aside);
  } catch {
    writable = false;
  }
  const backup = read(bak, parse);
  const restored = backup !== null && 'value' in backup ? backup : null;
  if (restored && writable) {
    try {
      copyFileSync(bak, path);
    } catch {
      // Restored in memory; the store's next save writes it.
    }
  }

  console.error(`[store] ${label} unreadable (${found.failure}), ${restored ? 'restored from backup' : 'started fresh'}${writable ? '' : ', not saved this run'}`);
  const outcome = `Couldn't read your ${label}, so Chickadee ${restored ? 'went back to the copy from your last launch' : 'started fresh'}`;
  notices.push(writable ? `${outcome}. The unreadable file is kept as ${basename(aside)}.` : `${outcome} and won't save changes this time.`);
  return { value: restored?.value ?? null, raw: restored?.raw ?? null, damaged: true, writable };
}
