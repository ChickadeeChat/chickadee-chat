import { MAX_FILE_SIZE_BYTES } from './fileSanitize';

/** A share lists at most this many files; past it the catalog is truncated. */
export const MAX_SHARED_FOLDER_FILES = 10_000;
/** Path segments, the file's own name included. */
export const MAX_SHARED_FOLDER_DEPTH = 16;
/** UTF-16 units across the whole relative path. */
export const MAX_SHARED_FOLDER_PATH_LEN = 400;
const MAX_SEGMENT_LEN = 255;
/** Files per download request; a bigger download chains requests. */
export const MAX_SHARED_FOLDER_FETCH_FILES = 256;

/**
 * Base64 characters of a sealed worst-case request: MAX_SHARED_FOLDER_FETCH_FILES refs whose paths are
 * MAX_SHARED_FOLDER_PATH_LEN units of 3 UTF-8 bytes each (no path holds a character JSON escapes), the JSON
 * around each, and the iv and tag. About 420 KB, under the signaling server's frame cap.
 */
export const SEALED_FOLDER_REQUEST_MAX_LEN = Math.ceil((MAX_SHARED_FOLDER_FETCH_FILES * (3 * MAX_SHARED_FOLDER_PATH_LEN + 40) + 64) / 3) * 4;

/** How a Space sees a shared folder; absent from the settings map = Off. */
export type SharedFolderAudience = 'everyone' | 'trusted';

/**
 * One file of a download request, named by its catalog path AND size, so a
 * host that rescanned in between can never serve one file under another's name.
 */
export interface SharedFolderFileRef {
  path: string;
  size: number;
}

/**
 * What a request's box seals, so the server sees neither the files asked for nor the catalog revision. No `files`
 * asks for the catalog, which `rev` makes conditional (the host answers -cancel 'unchanged' with no link); with
 * `files`, one link carries them in that order.
 */
export interface SharedFolderRequest {
  rev?: string;
  files?: SharedFolderFileRef[];
}

const RESERVED_PATH_CHARS = `:*?"<>|${String.fromCharCode(92)}`;

/** Controls, the invisible bidi controls, and Windows-reserved punctuation (the backslash included). */
function hasBadPathChar(path: string): boolean {
  for (const char of path) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
    if (code === 0x200e || code === 0x200f) return true;
    if ((code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)) return true;
    if (RESERVED_PATH_CHARS.includes(char)) return true;
  }
  return false;
}

/**
 * A catalog path is `/`-separated and relative to the share root. REJECTED,
 * never clamped: a clamped path names a different file. The host lists nothing
 * this refuses, and a requester drops whatever a host sends that fails it, so a
 * name that cannot be saved or shown honestly never reaches a prompt.
 */
export function sanitizeSharedFolderPath(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > MAX_SHARED_FOLDER_PATH_LEN) return null;
  if (hasBadPathChar(value)) return null;
  const segments = value.split('/');
  if (segments.length > MAX_SHARED_FOLDER_DEPTH) return null;
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.length > MAX_SEGMENT_LEN) return null;
    // Windows strips these on create, so a name ending in one cannot be what is on disk.
    if (segment.endsWith('.') || segment.endsWith(' ')) return null;
  }
  return value;
}

export function isSharedFolderFileSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_FILE_SIZE_BYTES;
}

/** 1..MAX_SHARED_FOLDER_FETCH_FILES refs; one bad entry rejects the request, so no index can shift. */
export function sanitizeSharedFolderFiles(value: unknown): SharedFolderFileRef[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SHARED_FOLDER_FETCH_FILES) return null;
  const out: SharedFolderFileRef[] = [];
  for (const entry of value) {
    const ref = entry as Partial<SharedFolderFileRef> | null;
    const path = sanitizeSharedFolderPath(ref?.path);
    const size = ref?.size;
    if (!path || !isSharedFolderFileSize(size)) return null;
    out.push({ path, size });
  }
  return out;
}

const REVISION_RE = /^[0-9a-f]{16}$/;

/** The catalog revision a conditional request carries: a hex digest prefix. */
export function sanitizeSharedFolderRev(value: unknown): string | undefined {
  return typeof value === 'string' && REVISION_RE.test(value) ? value : undefined;
}
