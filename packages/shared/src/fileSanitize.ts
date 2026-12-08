/** File-transfer input bounds + sanitizers, run on both sides of the wire. All pure. */
import type { FileOffer } from './protocol';
import { clampString } from './sanitize';

export const MAX_FILE_NAME_LEN = 160;
/** An anti-nonsense bound far above real use (64 GiB). */
export const MAX_FILE_SIZE_BYTES = 64 * 1024 ** 3;
export const MAX_FILE_REASON_LEN = 120;

/** null rejects the whole message. */
export function sanitizeFileOfferMeta(name: unknown, size: unknown, max = MAX_FILE_SIZE_BYTES): { name: string; size: number } | null {
  const safeName = clampString(name, MAX_FILE_NAME_LEN);
  if (!safeName) return null;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || size > max) {
    return null;
  }
  return { name: safeName, size };
}

export const MAX_BATCH_FILES = 32;

/**
 * A batch is 2..MAX_BATCH_FILES entries (a single file is a bare name and size). One bad entry rejects the batch rather than silently shrinking it.
 */
export function sanitizeFileOfferFiles(value: unknown): { name: string; size: number }[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_BATCH_FILES) return null;
  const out: { name: string; size: number }[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return null;
    const meta = sanitizeFileOfferMeta(
      (entry as { name?: unknown }).name,
      (entry as { size?: unknown }).size,
    );
    if (!meta) return null;
    out.push(meta);
  }
  return out;
}

/** An opened offer's names and sizes; null rejects the whole offer. */
export function sanitizeFileOffer(m: { name?: unknown; size?: unknown; files?: unknown }): FileOffer | null {
  if (m.files === undefined) return sanitizeFileOfferMeta(m.name, m.size);
  const files = sanitizeFileOfferFiles(m.files);
  if (!files) return null;
  // A batch's size is its total, bounded only by its files: the receiver recomputes it from them.
  const meta = sanitizeFileOfferMeta(m.name, m.size, files.length * MAX_FILE_SIZE_BYTES);
  return meta && { ...meta, files };
}

/**
 * Windows-Explorer-style collision suffix: "clip.mp4" + 2 → "clip (2).mp4".
 * Splits at the LAST dot; extension-less and leading-dot names append instead.
 * Callers loop n = 2, 3, … until the name is free.
 */
export function suffixedFileName(name: string, n: number): string {
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return `${name} (${n})`;
  return `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
}

// Control characters, plus the invisible bidi controls: U+202E alone makes
// "invoice<U+202E>gpj.exe" read as "invoiceexe.jpg" in a prompt or a folder.
// eslint-disable-next-line no-control-regex -- stripping control chars is the point
const UNSAFE_FILENAME_CHARS_RE = /[\\/:*?"<>|\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// Microsoft's documented set, wider than Windows 11 26200 enforces (it frees COM0, LPT0 and any name with an extension, measured), since older builds enforce more.
const WINDOWS_RESERVED_BASENAME_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * Shape an untrusted filename into a safe basename on Windows, prefixing
 * reserved device names (CON, PRN, AUX, NUL, CONIN$, CONOUT$, and COM or LPT
 * with a digit or a superscript 1-3), also before an extension. '' collapses to
 * 'download'. It is also the name an incoming-file prompt shows, so the prompt
 * names what will actually be saved; the native Save dialog remains the final
 * guard where one opens.
 */
export function sanitizeSaveFileName(value: unknown): string {
  let name = clampString(value, MAX_FILE_NAME_LEN).replace(UNSAFE_FILENAME_CHARS_RE, '_');
  name = name.replace(/^[. ]+/, '').replace(/[. ]+$/, '');
  if (!name) return 'download';
  // Win32's device-name parse (RtlIsDosDeviceName) also drops the spaces before an extension: "con .txt" names CON.
  const base = (name.split('.')[0] ?? '').trimEnd();
  return WINDOWS_RESERVED_BASENAME_RE.test(base) ? `_${name}` : name;
}
