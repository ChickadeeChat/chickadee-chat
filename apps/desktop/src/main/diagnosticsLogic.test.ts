import { randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { REPORT_LIMITS, defaultSettings, settingsSecrets } from '@chickadee/shared';
import { mintHostTls } from './hostTlsLogic';
import {
  LOG_LINE_MAX,
  RENDERER_BATCH_MAX,
  compressDump,
  dumpsToPrune,
  formatLogLine,
  parseRendererLines,
  gpuSummary,
  reportLog,
  scrubText,
  sendErrorFor,
  stripDump,
  tailLines,
} from './diagnosticsLogic';

describe('stripDump', () => {
  const STACK = Buffer.from('stack nobody here');
  const HEAP = Buffer.from('meet me at nine');
  const HANDLE = Buffer.from('C:\\Users\\nobody\\secret.txt', 'utf16le');
  const MODULE = Buffer.from('C:\\Users\\nobody\\app\\chickadee.exe', 'utf16le');
  const HOME = 'C:\\Users\\nobody';

  // Layout: header 32, directory 4 x 12 at 32, thread list 100, memory list 160, then data.
  const STACK_AT = 256;
  const HEAP_AT = 320;
  const HANDLE_AT = 384;
  const MODULE_AT = 512;

  function build(extraType?: number, badRva = false): Buffer {
    const buf = Buffer.alloc(768);
    buf.writeUInt32LE(0x504d444d, 0);
    buf.writeUInt32LE(extraType === undefined ? 4 : 5, 8);
    buf.writeUInt32LE(32, 12);
    const entries = [
      [3, 52, 100],
      [5, 36, 160],
      [12, HANDLE.length, badRva ? 100000 : HANDLE_AT],
      [4, MODULE.length, MODULE_AT],
    ];
    if (extraType !== undefined) entries.push([extraType, 0, 700]);
    entries.forEach(([type, size, rva], i) => {
      buf.writeUInt32LE(type, 32 + i * 12);
      buf.writeUInt32LE(size, 36 + i * 12);
      buf.writeUInt32LE(rva, 40 + i * 12);
    });
    buf.writeUInt32LE(1, 100);
    buf.writeUInt32LE(STACK.length, 100 + 4 + 32);
    buf.writeUInt32LE(STACK_AT, 100 + 4 + 36);
    buf.writeUInt32LE(2, 160);
    buf.writeUInt32LE(STACK.length, 164 + 8);
    buf.writeUInt32LE(STACK_AT, 164 + 12);
    buf.writeUInt32LE(HEAP.length, 180 + 8);
    buf.writeUInt32LE(HEAP_AT, 180 + 12);
    STACK.copy(buf, STACK_AT);
    HEAP.copy(buf, HEAP_AT);
    HANDLE.copy(buf, HANDLE_AT);
    MODULE.copy(buf, MODULE_AT);
    return buf;
  }

  it('zeroes heap, keeps the stack, drops handles and masks the username', () => {
    const raw = build();
    const out = stripDump(raw, HOME)!;
    expect(out.length).toBe(raw.length);
    expect(out.subarray(HEAP_AT, HEAP_AT + HEAP.length).every((b) => b === 0)).toBe(true);
    expect(out.subarray(STACK_AT, STACK_AT + STACK.length).toString()).toBe('stack ****** here');
    expect(out.readUInt32LE(32 + 2 * 12)).toBe(0);
    expect(out.subarray(HANDLE_AT, HANDLE_AT + HANDLE.length).every((b) => b === 0)).toBe(true);
    expect(out.subarray(MODULE_AT, MODULE_AT + MODULE.length).toString('utf16le')).toBe(
      'C:\\Users\\******\\app\\chickadee.exe',
    );
  });

  it('returns null for a wrong signature, an out-of-range RVA and a full-memory list', () => {
    const bad = build();
    bad.writeUInt32LE(0, 0);
    expect(stripDump(bad, HOME)).toBeNull();
    expect(stripDump(build(undefined, true), HOME)).toBeNull();
    expect(stripDump(build(9), HOME)).toBeNull();
  });
});

describe('formatLogLine', () => {
  const t = new Date('2026-10-27T12:34:56.789Z');

  it('prefixes ISO time, level and source, and keeps newlines', () => {
    expect(formatLogLine(t, 'warn', 'main', 'a\nb')).toBe('2026-10-27T12:34:56.789Z warn [main] a\nb');
  });

  it('caps the whole entry with an ellipsis', () => {
    const line = formatLogLine(t, 'info', 'renderer', 'x'.repeat(10_000));
    expect(line.length).toBe(LOG_LINE_MAX);
    expect(line.endsWith('…')).toBe(true);
  });

  it('leaves a line at the cap alone', () => {
    const prefix = formatLogLine(t, 'info', 'main', '').length;
    const line = formatLogLine(t, 'info', 'main', 'x'.repeat(LOG_LINE_MAX - prefix));
    expect(line.length).toBe(LOG_LINE_MAX);
    expect(line.endsWith('…')).toBe(false);
  });
});

describe('parseRendererLines', () => {
  it('splits the level off, defaulting to info', () => {
    expect(parseRendererLines(['warn a b', 'error x', 'plain text', 'info'])).toEqual([
      { level: 'warn', text: 'a b' },
      { level: 'error', text: 'x' },
      { level: 'info', text: 'plain text' },
      { level: 'info', text: 'info' },
    ]);
  });

  it('rejects non-arrays, skips non-strings, caps batch and line length', () => {
    expect(parseRendererLines('nope')).toEqual([]);
    expect(parseRendererLines([1, null, 'info ok'])).toEqual([{ level: 'info', text: 'ok' }]);
    expect(parseRendererLines(Array.from({ length: 500 }, () => 'info a'))).toHaveLength(RENDERER_BATCH_MAX);
    expect(parseRendererLines(['info ' + 'x'.repeat(9000)])[0].text).toHaveLength(LOG_LINE_MAX);
  });
});

describe('dumpsToPrune', () => {
  it('keeps the newest N by mtime', () => {
    const entries = [
      { path: 'a', mtimeMs: 1 },
      { path: 'd', mtimeMs: 4 },
      { path: 'b', mtimeMs: 2 },
      { path: 'e', mtimeMs: 5 },
      { path: 'c', mtimeMs: 3 },
    ];
    expect(dumpsToPrune(entries, 3).sort()).toEqual(['a', 'b']);
    expect(dumpsToPrune(entries.slice(0, 2), 3)).toEqual([]);
  });
});

describe('scrubText', () => {
  const none: string[] = [];

  it('redacts each secret, exactly and everywhere', () => {
    expect(scrubText('hi Alice123, Alice123 here', ['Alice123'], '')).toBe('hi <redacted>, <redacted> here');
    expect(scrubText('a.b+c(d)', ['a.b+c(d)'], '')).toBe('<redacted>');
  });

  it('redacts the longest secret first when one contains another', () => {
    expect(scrubText('key=abcdef-123456', ['abcdef', 'abcdef-123456'], '')).toBe('key=<redacted>');
  });

  it('skips secrets under 6 characters', () => {
    expect(scrubText('the room is open', ['room', 'open'], '')).toBe('the room is open');
    expect(scrubText('abcdef', ['abcde'], '')).toBe('abcdef');
  });

  it('replaces the home dir in either slash style, case-insensitively', () => {
    const home = 'C:\\Users\\nobody';
    expect(scrubText('C:\\Users\\nobody\\AppData\\x', none, home)).toBe('~\\AppData\\x');
    expect(scrubText('C:/Users/nobody/AppData/x', none, home)).toBe('~/AppData/x');
    expect(scrubText('c:\\users\\NOBODY\\x', none, home)).toBe('~\\x');
    expect(scrubText('C:\\\\Users\\\\nobody\\\\x', none, home)).toBe('~\\\\x');
  });

  it('keeps a raw home dir with a space whole', () => {
    expect(scrubText('C:\\Users\\Jane Doe\\AppData\\x', none, 'C:\\Users\\Jane Doe')).toBe('~\\AppData\\x');
  });

  // A renderer stack names each script by its file URL, which percent-encodes a space or a non-ASCII letter.
  it('replaces the home dir where a file URL spells it', () => {
    const frame = (folder: string): string =>
      `at Dc (file:///C:/Users/${folder}/AppData/Local/Programs/chickadee/resources/app.asar/out/renderer/assets/index.js:40:12)`;
    expect(scrubText(frame('Jane%20Doe'), none, 'C:\\Users\\Jane Doe')).not.toMatch(/Jane/);
    expect(scrubText(frame('Zo%C3%AB'), none, 'C:\\Users\\Zoë')).not.toMatch(/Zo/);
  });

  it('replaces the home dir in its 8.3 short spelling', () => {
    const line = "EPERM, rmdir 'C:\\Users\\JANEDO~1\\AppData\\Local\\Temp\\chickadee-report'";
    expect(scrubText(line, none, 'C:\\Users\\Jane Doe')).not.toMatch(/JANEDO/);
  });

  it('redacts the host TLS key in the escaped spelling a logged object gives it', () => {
    const settings = { ...defaultSettings(), hostTls: mintHostTls() };
    const body = settings.hostTls.key.split('\n').filter((row) => row && !row.startsWith('-----'));
    const out = scrubText(`[x] ${JSON.stringify({ hostTls: settings.hostTls })}`, settingsSecrets(settings), '');
    for (const row of body) expect(out).not.toContain(row);
  });

  it('replaces IPv4 literals', () => {
    expect(scrubText('from 192.168.1.20:8080 and 10.0.0.1', none, '')).toBe('from <ip>:8080 and <ip>');
  });

  it('replaces IPv6 literals', () => {
    expect(scrubText('peer 2001:db8:85a3:0:0:8a2e:370:7334 up', none, '')).toBe('peer <ip> up');
    expect(scrubText('peer 2001:db8::1 up', none, '')).toBe('peer <ip> up');
    expect(scrubText('loopback ::1 ok', none, '')).toBe('loopback <ip> ok');
  });

  it('replaces an IPv4-mapped IPv6 address whole', () => {
    expect(scrubText('from ::ffff:192.168.1.20 ok', none, '')).toBe('from <ip> ok');
  });

  it('replaces a full IPv6 address followed by a port, keeping the port', () => {
    expect(scrubText('connect ECONNREFUSED 2a02:a45f:1234:5678:9abc:def0:1234:5678:443', none, '')).toBe(
      'connect ECONNREFUSED <ip>:443',
    );
  });

  it('removes the input V8 quotes in a JSON error, in each of its forms', () => {
    const errorFor = (raw: string): string => {
      try {
        JSON.parse(raw);
      } catch (err) {
        return `failed to read x.json ${String(err)}`;
      }
      throw new Error('parsed');
    };
    for (const raw of [
      String.fromCharCode(0, 0) + '{"text":"meet me at nine"}',
      '[1, 2, meet me at the pub tonight with the rest]',
      '{"a":["meet me at the pub", tonight]}',
      'meet',
    ]) {
      const line = errorFor(raw);
      expect(line).toMatch(/"/);
      const out = scrubText(`${line}\n"next" line`, none, '');
      expect(out).not.toMatch(/meet|pub|tonight/);
      expect(out).toContain('<json> is not valid JSON\n"next" line');
    }
  });

  it('leaves timestamps, hex ids and scope operators alone', () => {
    const stamp = '2026-10-27T12:34:56.789Z info [room] joined deadbeef12 std::string 12:34:56';
    expect(scrubText(stamp, none, '')).toBe(stamp);
  });
});

describe('tailLines', () => {
  it('returns short text whole', () => {
    expect(tailLines('a\nb', 100)).toBe('a\nb');
  });

  it('keeps the last whole lines within the budget', () => {
    expect(tailLines('aaaa\nbbbb\ncccc', 9)).toBe('cccc');
    expect(tailLines('aaaa\nbbbb\ncccc', 10)).toBe('bbbb\ncccc');
  });

  it('is empty when no line start fits', () => {
    expect(tailLines('x'.repeat(50), 10)).toBe('');
  });
});

describe('reportLog', () => {
  it('scrubs before it cuts, so a redaction cannot push a full log past the cap', () => {
    // A 7-char name becomes the 10-char redaction: each line grows by 3 bytes.
    const line = 'peer joined as Robbie1\n';
    const text = line.repeat(Math.ceil(REPORT_LIMITS.logBytes / line.length) + 10);
    const out = reportLog(text, ['Robbie1'], '/home/nobody');
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(REPORT_LIMITS.logBytes);
    expect(out).not.toContain('Robbie1');
    expect(out.endsWith('peer joined as <redacted>\n')).toBe(true);
  });
});

describe('compressDump', () => {
  it('fits a mostly-empty dump far over the cap, and gunzips back to it', async () => {
    const raw = Buffer.alloc(REPORT_LIMITS.dumpBytes + 2 * 1024 * 1024);
    raw.write('MDMP header and a few frames', 0);
    const packed = await compressDump(raw);
    expect(packed).not.toBeNull();
    expect(packed!.length).toBeLessThanOrEqual(REPORT_LIMITS.dumpBytes);
    expect(gunzipSync(packed!).equals(raw)).toBe(true);
  });

  it('drops a dump that is over the cap even gzipped', async () => {
    expect(await compressDump(randomBytes(REPORT_LIMITS.dumpBytes + 1024))).toBeNull();
  });
});

describe('gpuSummary', () => {
  it('reads the active device as hex plus driver', () => {
    const info = {
      gpuDevice: [
        { active: false, vendorId: 32902, deviceId: 1 },
        { active: true, vendorId: 4318, deviceId: 8710, driverVendor: 'NVIDIA', driverVersion: '31.0.15.3623' },
      ],
    };
    expect(gpuSummary(info)).toBe('vendor 10de device 2206 NVIDIA 31.0.15.3623');
  });

  it('is empty for an unexpected shape', () => {
    expect(gpuSummary(null)).toBe('');
    expect(gpuSummary({})).toBe('');
    expect(gpuSummary({ gpuDevice: [{ vendorId: 'x' }] })).toBe('');
  });
});

describe('sendErrorFor', () => {
  it('maps the Worker statuses', () => {
    expect(sendErrorFor(413)).toBe('too-large');
    expect(sendErrorFor(429)).toBe('rate-limited');
    expect(sendErrorFor(404)).toBe('closed');
    expect(sendErrorFor(410)).toBe('closed');
    expect(sendErrorFor(400)).toBe('failed');
    expect(sendErrorFor(500)).toBe('failed');
  });
});
