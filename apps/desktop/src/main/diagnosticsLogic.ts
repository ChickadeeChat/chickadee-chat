import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { REPORT_LIMITS } from '@chickadee/shared';

export type LogLevel = 'info' | 'warn' | 'error';
export type LogSource = 'main' | 'renderer';

export const LOG_LINE_MAX = 4096;
export const RENDERER_BATCH_MAX = 200;
export const DUMPS_KEPT = 3;

const LEVELS: readonly string[] = ['info', 'warn', 'error'];

export function formatLogLine(time: Date, level: LogLevel, source: LogSource, text: string): string {
  const line = `${time.toISOString()} ${level} [${source}] ${text}`;
  return line.length > LOG_LINE_MAX ? `${line.slice(0, LOG_LINE_MAX - 1)}…` : line;
}

/** The renderer sends `${level} ${text}` per line; a renderer may send anything. */
export function parseRendererLines(value: unknown): { level: LogLevel; text: string }[] {
  if (!Array.isArray(value)) return [];
  const out: { level: LogLevel; text: string }[] = [];
  for (const raw of value.slice(0, RENDERER_BATCH_MAX)) {
    if (typeof raw !== 'string') continue;
    const space = raw.indexOf(' ');
    const head = space === -1 ? raw : raw.slice(0, space);
    const known = space !== -1 && LEVELS.includes(head);
    out.push({
      level: known ? (head as LogLevel) : 'info',
      text: (known ? raw.slice(space + 1) : raw).slice(0, LOG_LINE_MAX),
    });
  }
  return out;
}

export function dumpsToPrune(entries: { path: string; mtimeMs: number }[], keep: number): string[] {
  return [...entries]
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(keep)
    .map((e) => e.path);
}

const gzipAsync = promisify(gzip);

/** A dump gzipped for a report (a minidump is mostly empty memory), or null when it is still over the cap. */
export async function compressDump(raw: Uint8Array): Promise<Buffer | null> {
  const packed = await gzipAsync(raw);
  return packed.length <= REPORT_LIMITS.dumpBytes ? packed : null;
}

/** A dump cut to what a stack walk needs (thread stacks, modules, contexts), or null when it cannot be parsed or holds full memory. */
export function stripDump(raw: Uint8Array, homeDir: string): Buffer | null {
  const src = Buffer.from(raw.buffer, raw.byteOffset, raw.length);
  const out = Buffer.from(raw);
  const u32 = (at: number): number => src.readUInt32LE(at);
  const span = (at: number, size: number): [number, number] => {
    if (at + size > src.length) throw new RangeError('span outside dump');
    return [at, at + size];
  };
  const memory: [number, number][] = [];
  const stacks: [number, number][] = [];
  const handles: [number, number][] = [];
  try {
    if (u32(0) !== 0x504d444d) return null;
    const count = u32(8);
    const dir = u32(12);
    for (let i = 0; i < count; i++) {
      const entry = dir + i * 12;
      span(entry, 12);
      const type = u32(entry);
      const [start, end] = span(u32(entry + 8), u32(entry + 4));
      if (type === 9) return null;
      if (type === 12) {
        out.writeUInt32LE(0, entry);
        handles.push([start, end]);
      } else if (type === 3 || type === 5) {
        const stride = type === 3 ? 48 : 16;
        for (let j = 0, n = u32(start); j < n; j++) {
          const item = start + 4 + j * stride;
          span(item, stride);
          if (type === 3) stacks.push(span(u32(item + 36), u32(item + 32)));
          else memory.push(span(u32(item + 12), u32(item + 8)));
        }
      }
    }
  } catch {
    return null;
  }
  for (const [s, e] of memory) out.fill(0, s, e);
  for (const [s, e] of stacks) src.copy(out, s, s, e);
  for (const [s, e] of handles) out.fill(0, s, e);
  const name = homeDir.split(/[\\/]/).pop() ?? '';
  if (name.length >= 3) {
    for (const enc of ['utf8', 'utf16le'] as const) {
      const needle = Buffer.from(name, enc);
      const mask = Buffer.from('*'.repeat(name.length), enc);
      for (let at = out.indexOf(needle); at !== -1; at = out.indexOf(needle, at + needle.length)) mask.copy(out, at);
    }
  }
  return out;
}

const MIN_SECRET_LEN = 6;
const REDACTED = '<redacted>';
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
// A candidate only; ipv6Replacement decides, so timestamps (12:34:56) and `std::string` survive.
// The tail is an IPv4-mapped address's dotted quad or a :port after a full address.
const IPV6_CANDIDATE_RE =
  /(?<![0-9a-z:])[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}(?::(?:\d{1,3}\.){3}\d{1,3}|:\d{1,5})?(?![0-9a-z:]|\.\d)/gi;
const SEPARATORS = '[' + String.fromCharCode(92, 92) + '/]+';
// Any profile folder, in the spellings the home-dir pass cannot know: a file URL (Jane%20Doe) or an 8.3 short name.
const PROFILE_RE = new RegExp(
  `${String.fromCharCode(92)}b[a-z]:${SEPARATORS}users${SEPARATORS}[^${String.fromCharCode(92, 92)}/:*?"<>|'${String.fromCharCode(92)}s]+`,
  'gi',
);
// V8 quotes up to ~21 chars of a bad JSON input (`"…"...`, `..."…"`, `"…"`); bounded so a stray quote cannot reach a later line.
const JSON_SNIPPET_RE = /(?:\.\.\.)?"[^]{0,32}?"(?:\.\.\.)? is not valid JSON/g;

function ipv6Replacement(match: string): string {
  if (!/[0-9a-f]/i.test(match)) return match;
  if (match.includes('::')) {
    return match.indexOf('::') !== match.lastIndexOf('::') || match.includes(':::') ? match : '<ip>';
  }
  const parts = match.split(':');
  if (parts.length === 9) return `<ip>:${parts[8]}`;
  return parts.length === (match.includes('.') ? 7 : 8) ? '<ip>' : match;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Redacts text bound for a report: quoted JSON input, home dir (a secret may sit inside it), exact secrets longest first, then IP literals. */
export function scrubText(text: string, secrets: readonly string[], homeDir: string): string {
  let out = text.replace(JSON_SNIPPET_RE, '<json> is not valid JSON');
  const segments = homeDir.split(/[\\/]+/).filter(Boolean).map(escapeRegExp);
  if (segments.length > 0) {
    const lead = /^[\\/]/.test(homeDir) ? SEPARATORS : '';
    out = out.replace(new RegExp(lead + segments.join(SEPARATORS), 'gi'), '~');
  }
  out = out.replace(PROFILE_RE, '~');
  const usable = [...new Set(secrets)].filter((s) => s.length >= MIN_SECRET_LEN).sort((a, b) => b.length - a.length);
  for (const secret of usable) out = out.split(secret).join(REDACTED);
  return out.replace(IPV6_CANDIDATE_RE, ipv6Replacement).replace(IPV4_RE, '<ip>');
}

/** The last `maxBytes` bytes of `text`, cut at a line start so no half line leads. */
export function tailLines(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, 'utf8');
  if (buf.length <= maxBytes) return text;
  const tail = buf.subarray(buf.length - maxBytes).toString('utf8');
  const nl = tail.indexOf('\n');
  // The cut may land mid-line (or mid-character): drop through the first newline.
  return nl === -1 ? '' : tail.slice(nl + 1);
}

/** The log a report carries: scrubbed before the cut, since a redaction can lengthen it past the cap the Worker enforces. */
export function reportLog(text: string, secrets: readonly string[], homeDir: string): string {
  return tailLines(scrubText(text, secrets, homeDir), REPORT_LIMITS.logBytes);
}

/** The active GPU from `app.getGPUInfo('basic')`, or '' when the shape is unexpected. */
export function gpuSummary(info: unknown): string {
  const devices = (info as { gpuDevice?: unknown } | null)?.gpuDevice;
  if (!Array.isArray(devices)) return '';
  const gpu = (devices.find((d) => d && typeof d === 'object' && (d as { active?: unknown }).active === true) ??
    devices[0]) as Record<string, unknown> | undefined;
  if (!gpu || typeof gpu.vendorId !== 'number' || typeof gpu.deviceId !== 'number') return '';
  const hex = (n: number): string => n.toString(16).padStart(4, '0');
  const parts = [`vendor ${hex(gpu.vendorId)} device ${hex(gpu.deviceId)}`];
  if (typeof gpu.driverVendor === 'string' && gpu.driverVendor) parts.push(gpu.driverVendor);
  if (typeof gpu.driverVersion === 'string' && gpu.driverVersion) parts.push(gpu.driverVersion);
  return parts.join(' ');
}

export function sendErrorFor(status: number): 'too-large' | 'rate-limited' | 'closed' | 'failed' {
  if (status === 413) return 'too-large';
  if (status === 429) return 'rate-limited';
  // 404: the Worker was deleted; 410: it was closed. Installed builds outlive it, so neither may read as "try again later".
  if (status === 404 || status === 410) return 'closed';
  return 'failed';
}
