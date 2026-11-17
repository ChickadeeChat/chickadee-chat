import { createHash } from 'node:crypto';
import path from 'node:path';
import { MAX_SHARED_FOLDER_FILES, sanitizeSharedFolderPath } from '@chickadee/shared';
import type { ShareRootRefusal, SharedFolderSkipCounts } from '../ipc/channels';

/**
 * The shared folder's pure decisions, Electron-free so they run under vitest
 * (the windowSize/hotkeyLogic split). Paths take a path API so a test can pin
 * Windows semantics on any OS.
 */

export type PathApi = Pick<typeof path, 'isAbsolute' | 'parse' | 'relative' | 'resolve' | 'sep'>;

export function isSameOrInside(child: string, parent: string, p: PathApi = path): boolean {
  if (!child || !parent) return false;
  const rel = p.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

export interface ShareRootContext {
  home: string;
  /** Roaming and Local app data: every app's secrets, this one's identity tokens among them. */
  appData: string[];
  userData: string;
  systemRoots: string[];
  /** Allowed, but everything personal inside them would be visible. */
  broadFolders: string[];
  /** Where received files land: sharing it would publish them the moment they arrive. */
  downloadDir: string;
}

export type ShareRootVerdict = { ok: true; warning?: 'broad' } | { ok: false; reason: ShareRootRefusal };

/** Re-run on every scan, never trusted from the pick: the path lives in a settings file the renderer writes. */
export function evaluateShareRoot(root: string, ctx: ShareRootContext, p: PathApi = path): ShareRootVerdict {
  if (!root || !p.isAbsolute(root)) return { ok: false, reason: 'not-absolute' };
  const r = p.resolve(root);
  const inside = (child: string, parent: string): boolean => isSameOrInside(child, parent, p);
  if (p.parse(r).root === r) return { ok: false, reason: 'drive-root' };
  // Before app data, which the home folder contains: the whole folder is the better reason to give.
  if (inside(ctx.home, r)) return { ok: false, reason: 'home' };
  if ([ctx.userData, ...ctx.appData].some((dir) => inside(r, dir) || inside(dir, r))) {
    return { ok: false, reason: 'app-data' };
  }
  if (ctx.systemRoots.some((dir) => inside(r, dir) || inside(dir, r))) return { ok: false, reason: 'system' };
  if (inside(r, ctx.downloadDir) || inside(ctx.downloadDir, r)) return { ok: false, reason: 'overlap-downloads' };
  return ctx.broadFolders.some((dir) => dir && p.relative(dir, r) === '') ? { ok: true, warning: 'broad' } : { ok: true };
}

const SYSTEM_NAMES = new Set(['desktop.ini', 'thumbs.db', 'ehthumbs.db', '$recycle.bin', 'system volume information']);
const TEMP_SUFFIXES = ['.part', '.tmp', '.crdownload'];

export type SkipReason = 'hidden' | 'system';

/** Name rules only: Node cannot read Windows' Hidden attribute. */
export function skipReason(name: string, includeHidden: boolean): SkipReason | null {
  const lower = name.toLowerCase();
  if (SYSTEM_NAMES.has(lower) || lower.startsWith('~$') || TEMP_SUFFIXES.some((s) => lower.endsWith(s))) return 'system';
  if (!includeHidden && name.startsWith('.')) return 'hidden';
  return null;
}

/**
 * A cloud-only OneDrive placeholder reports a real size over no allocated
 * blocks, and serving one would make OneDrive download it onto the host first.
 * The size floor is load-bearing: NTFS keeps a file of a few hundred bytes
 * inside its MFT record, which also reports zero blocks (measured, 50 bytes).
 */
export function isCloudOnly(size: number, blocks: number): boolean {
  return blocks === 0 && size > 4096;
}

export interface ScanDirent {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
}

export interface ScanIo {
  readdir: (dir: string) => Promise<ScanDirent[]>;
  stat: (file: string) => Promise<{ size: number; mtimeMs: number; blocks: number }>;
  join: (...parts: string[]) => string;
}

export interface CatalogEntry {
  path: string;
  size: number;
  mtimeMs: number;
}

export interface ScanResult {
  /** Breadth-first and name-ordered, so the cap keeps the top of the tree and a rescan of an unchanged tree is identical. */
  entries: CatalogEntry[];
  /** Every indexed folder, filled as the walk goes, so the watcher can tell a scan's own access-time noise from real changes. */
  dirs: Set<string>;
  bytes: number;
  truncated: boolean;
  skipped: SharedFolderSkipCounts;
}

/**
 * Only plain files and folders are ever indexed: a Dirent reports symlinks and
 * junctions as neither, so they are never followed. A subfolder that cannot be
 * read is skipped; the root failing is the caller's error to report.
 */
export async function scanShare(
  root: string,
  includeHidden: boolean,
  io: ScanIo,
  dirs: Set<string> = new Set(),
): Promise<ScanResult> {
  const result: ScanResult = {
    entries: [],
    dirs,
    bytes: 0,
    truncated: false,
    skipped: { hidden: 0, links: 0, system: 0, cloud: 0, invalid: 0 },
  };
  const queue = [''];
  for (let q = 0; q < queue.length && !result.truncated; q += 1) {
    const dir = queue[q];
    let dirents: ScanDirent[];
    try {
      dirents = await io.readdir(dir ? io.join(root, ...dir.split('/')) : root);
    } catch (err) {
      if (!dir) throw err;
      continue;
    }
    dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const d of dirents) {
      if (!d.isFile && !d.isDirectory) {
        result.skipped.links += 1;
        continue;
      }
      const reason = skipReason(d.name, includeHidden);
      if (reason) {
        result.skipped[reason] += 1;
        continue;
      }
      const rel = dir ? `${dir}/${d.name}` : d.name;
      if (!sanitizeSharedFolderPath(rel)) {
        result.skipped.invalid += 1;
        continue;
      }
      if (d.isDirectory) {
        result.dirs.add(rel);
        queue.push(rel);
        continue;
      }
      let st: { size: number; mtimeMs: number; blocks: number };
      try {
        st = await io.stat(io.join(root, ...rel.split('/')));
      } catch {
        result.skipped.invalid += 1;
        continue;
      }
      if (isCloudOnly(st.size, st.blocks)) {
        result.skipped.cloud += 1;
        continue;
      }
      if (result.entries.length >= MAX_SHARED_FOLDER_FILES) {
        result.truncated = true;
        break;
      }
      result.entries.push({ path: rel, size: st.size, mtimeMs: st.mtimeMs });
      result.bytes += st.size;
    }
  }
  return result;
}

/**
 * The catalog as it travels: compact rows, mtimes to the millisecond. The
 * revision is a digest of the listing itself, so a rescan of an unchanged tree
 * answers a conditional request with `unchanged`.
 */
export function serializeCatalog(scan: ScanResult): { rev: string; bytes: Uint8Array } {
  const files = scan.entries.map((e) => [e.path, e.size, Math.floor(e.mtimeMs)]);
  const rev = createHash('sha1').update(JSON.stringify([scan.truncated, files])).digest('hex').slice(0, 16);
  return { rev, bytes: new TextEncoder().encode(JSON.stringify({ v: 1, rev, truncated: scan.truncated, files })) };
}
