import {
  MAX_SHARED_FOLDER_FILES,
  isSharedFolderFileSize,
  sanitizeSharedFolderPath,
  sanitizeSharedFolderRev,
  type SharedFolderFileRef,
} from '@chickadee/shared';

/** The most a catalog may weigh on the wire; the longest paths at the file cap stay under it. */
export const MAX_CATALOG_BYTES = 8 * 1024 * 1024;

export interface CatalogFile {
  path: string;
  name: string;
  size: number;
  /** Epoch ms. */
  mtime: number;
}

export interface Catalog {
  rev: string;
  truncated: boolean;
  files: CatalogFile[];
}

/**
 * A host's catalog is hostile input. Anything malformed rejects the whole
 * catalog; a bad or duplicate row costs only itself.
 */
export function parseCatalog(text: string): Catalog | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const { v, rev, truncated, files } = raw as Record<string, unknown>;
  const safeRev = sanitizeSharedFolderRev(rev);
  if (v !== 1 || !safeRev || !Array.isArray(files)) return null;
  const seen = new Set<string>();
  const out: CatalogFile[] = [];
  for (const row of files.slice(0, MAX_SHARED_FOLDER_FILES)) {
    if (!Array.isArray(row)) continue;
    const [rawPath, size, mtime] = row as unknown[];
    const path = sanitizeSharedFolderPath(rawPath);
    if (!path || seen.has(path) || !isSharedFolderFileSize(size)) continue;
    if (typeof mtime !== 'number' || !Number.isFinite(mtime)) continue;
    seen.add(path);
    out.push({ path, name: path.slice(path.lastIndexOf('/') + 1), size, mtime });
  }
  return { rev: safeRev, truncated: truncated === true || files.length > MAX_SHARED_FOLDER_FILES, files: out };
}

export interface FolderSummary {
  name: string;
  path: string;
  files: number;
  bytes: number;
  /** Newest file anywhere beneath it. */
  mtime: number;
}

export interface FolderView {
  folders: FolderSummary[];
  files: CatalogFile[];
}

/** One folder's direct children, each subfolder rolled up. */
export function listFolder(catalog: Catalog, dir: string): FolderView {
  const prefix = dir ? `${dir}/` : '';
  const folders = new Map<string, FolderSummary>();
  const files: CatalogFile[] = [];
  for (const file of catalog.files) {
    if (!file.path.startsWith(prefix)) continue;
    const rest = file.path.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash < 0) {
      files.push(file);
      continue;
    }
    const name = rest.slice(0, slash);
    const folder = folders.get(name) ?? { name, path: `${prefix}${name}`, files: 0, bytes: 0, mtime: 0 };
    folder.files += 1;
    folder.bytes += file.size;
    folder.mtime = Math.max(folder.mtime, file.mtime);
    folders.set(name, folder);
  }
  return { folders: [...folders.values()], files };
}

/** Every file whose path contains the query, case-insensitively. */
export function searchCatalog(catalog: Catalog, query: string): CatalogFile[] {
  const q = query.trim().toLowerCase();
  return q ? catalog.files.filter((file) => file.path.toLowerCase().includes(q)) : [];
}

export interface DownloadItem {
  ref: SharedFolderFileRef;
  name: string;
  /** Where it lands under the download folder: '' for a loose file, else the picked folder's own tree. */
  relDir: string;
}

/**
 * A picked folder keeps its tree under its own name, suffixed " (2)" when an
 * earlier pick took it; a picked file lands loose.
 * A file covered twice (a folder and something inside it both picked) comes once.
 */
export function planDownload(catalog: Catalog, folderPaths: string[], filePaths: string[]): DownloadItem[] {
  const items: DownloadItem[] = [];
  const taken = new Set<string>();
  const tops = new Set<string>();
  for (const folder of [...folderPaths].sort((a, b) => a.length - b.length)) {
    const parent = folder.slice(0, folder.lastIndexOf('/') + 1);
    const name = folder.slice(parent.length);
    let top: string | undefined;
    for (const file of catalog.files) {
      if (taken.has(file.path) || !file.path.startsWith(`${folder}/`)) continue;
      taken.add(file.path);
      if (top === undefined) {
        // main allocates one top folder per requested name, so two picks named alike would merge.
        top = name;
        for (let n = 2; tops.has(top); n++) top = `${name} (${n})`;
        tops.add(top);
      }
      const rel = file.path.slice(parent.length);
      items.push({ ref: { path: file.path, size: file.size }, name: file.name, relDir: top + rel.slice(name.length, rel.lastIndexOf('/')) });
    }
  }
  const byPath = new Map(catalog.files.map((file) => [file.path, file]));
  for (const path of filePaths) {
    const file = byPath.get(path);
    if (!file || taken.has(path)) continue;
    taken.add(path);
    items.push({ ref: { path, size: file.size }, name: file.name, relDir: '' });
  }
  return items;
}

// Runs, installs or mounts something when opened. Disk images are here because
// what they mount skips Mark-of-the-Web.
const EXECUTABLE_EXTENSIONS = new Set([
  'exe', 'msi', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller', 'bat', 'cmd', 'com', 'cpl',
  'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'scr', 'pif', 'lnk', 'url', 'jar',
  'reg', 'msc', 'dll', 'sys', 'inf', 'application', 'appref-ms', 'gadget', 'iso', 'img', 'vhd', 'vhdx',
]);

export function isExecutableName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot >= 0 && EXECUTABLE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}
