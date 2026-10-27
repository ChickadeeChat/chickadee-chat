import { createWriteStream, mkdirSync, readdirSync, renameSync, rmSync, statSync, type WriteStream } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import { format } from 'node:util';
import { app, crashReporter, shell } from 'electron';
import {
  REPORT_FORMAT,
  REPORT_LIMITS,
  diagnosticSettings,
  settingsSecrets,
  type ReportDraft,
  type ReportManifest,
  type ReportSendError,
  type ReportStatus,
} from '@chickadee/shared';
import { reportUrl } from './config';
import { handleInvoke } from './ipcHandle';
import { getSettings } from './settings';
import {
  DUMPS_KEPT,
  dumpsToPrune,
  formatLogLine,
  gpuSummary,
  parseRendererLines,
  scrubText,
  sendErrorFor,
  shouldRotate,
  tailLines,
  type LogLevel,
  type LogSource,
} from './diagnosticsLogic';

let stream: WriteStream | null = null;
let size = 0;
let rotating = false;
let held: string[] = [];
let logPath = '';
let rotatedPath = '';

function open(): void {
  stream = createWriteStream(logPath, { flags: 'a' });
  // Logging must never throw into the app, and a log error cannot be logged.
  stream.on('error', () => {});
}

function write(line: string): void {
  if (!stream) return;
  if (rotating) {
    held.push(line);
    return;
  }
  const bytes = Buffer.byteLength(line) + 1;
  if (shouldRotate(size, bytes)) {
    rotating = true;
    held.push(line);
    // Windows cannot rename an open file, so the rename waits for the stream to close.
    stream.end(() => {
      try {
        rmSync(rotatedPath, { force: true });
        renameSync(logPath, rotatedPath);
      } catch {
        // The append continues in the old file.
      }
      size = 0;
      open();
      rotating = false;
      const pending = held;
      held = [];
      for (const l of pending) write(l);
    });
    return;
  }
  stream.write(`${line}\n`);
  size += bytes;
}

function record(level: LogLevel, source: LogSource, text: string): void {
  write(formatLogLine(new Date(), level, source, text));
}

export function writeRendererLines(lines: unknown): void {
  for (const { level, text } of parseRendererLines(lines)) record(level, 'renderer', text);
}

export function stopDiagnostics(): void {
  stream?.end();
  stream = null;
}

function findDumps(dir: string): { path: string; mtimeMs: number }[] {
  const found: { path: string; mtimeMs: number }[] = [];
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findDumps(path));
    else if (entry.name.endsWith('.dmp')) {
      try {
        found.push({ path, mtimeMs: statSync(path).mtimeMs });
      } catch {
        // Vanished between listing and stat.
      }
    }
  }
  return found;
}

export function startDiagnostics(): void {
  // Dumps stay on this machine; Windows Crashpad keeps them under <crashDumps>/reports.
  crashReporter.start({ uploadToServer: false });
  for (const path of dumpsToPrune(findDumps(app.getPath('crashDumps')), DUMPS_KEPT)) rmSync(path, { force: true });

  try {
    const dir = join(app.getPath('userData'), 'logs');
    mkdirSync(dir, { recursive: true });
    logPath = join(dir, 'chickadee.log');
    rotatedPath = join(dir, 'chickadee.1.log');
    try {
      size = statSync(logPath).size;
    } catch {
      size = 0;
    }
    open();
  } catch {
    return;
  }

  for (const level of ['info', 'warn', 'error'] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      try {
        record(level, 'main', format(...args));
      } catch {
        // A value that cannot be formatted is not worth a crash.
      }
    };
  }

  console.info(
    `[diagnostics] start v${app.getVersion()} electron ${process.versions.electron} windows ${release()} packaged=${app.isPackaged}`,
  );
  process.on('uncaughtExceptionMonitor', (err, origin) => console.error('uncaughtException', origin, err));
  process.on('unhandledRejection', (reason) => console.error('unhandledRejection', reason));
  app.on('child-process-gone', (_e, details) => console.error('child-process-gone', details));
}

const SEND_TIMEOUT_MS = 20_000;
const SECRET_ENV = ['CHICKADEE_JOIN_SECRET', 'CHICKADEE_TURN_USERNAME', 'CHICKADEE_TURN_CREDENTIAL'] as const;

const logsDir = (): string => join(app.getPath('userData'), 'logs');

function newestDump(): { path: string; mtimeMs: number } | undefined {
  return findDumps(app.getPath('crashDumps')).sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
}

async function seenMarker(): Promise<number> {
  try {
    const n = Number((await readFile(join(logsDir(), 'crash-seen'), 'utf8')).trim());
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

async function reportStatus(): Promise<ReportStatus> {
  const newest = newestDump();
  return {
    crashAt: newest ? new Date(newest.mtimeMs).toISOString() : null,
    unseen: newest !== undefined && newest.mtimeMs > (await seenMarker()),
  };
}

async function markCrashSeen(): Promise<void> {
  const newest = newestDump();
  if (!newest) return;
  try {
    await mkdir(logsDir(), { recursive: true });
    await writeFile(join(logsDir(), 'crash-seen'), String(newest.mtimeMs));
  } catch (err) {
    console.error('[report] crash marker', err);
  }
}

async function readIfPresent(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

/** A renderer may send anything. */
function parseDraft(value: unknown): ReportDraft {
  const d = (value ?? {}) as Record<string, unknown>;
  const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    description: text(d.description, REPORT_LIMITS.descriptionChars),
    contact: text(d.contact, REPORT_LIMITS.contactChars),
    includeLogs: d.includeLogs === true,
    includeCrash: d.includeCrash === true,
  };
}

interface Bundle {
  manifest: ReportManifest;
  settings: string;
  log: string;
  dump: Buffer | null;
}

async function buildBundle(draft: ReportDraft): Promise<Bundle> {
  const settings = getSettings();
  const secrets = [...settingsSecrets(settings), ...SECRET_ENV.map((k) => process.env[k] ?? '').filter(Boolean)];
  const home = homedir();

  let log = '';
  if (draft.includeLogs) {
    const joined = (await readIfPresent(join(logsDir(), 'chickadee.1.log'))) + (await readIfPresent(join(logsDir(), 'chickadee.log')));
    log = scrubText(tailLines(joined, REPORT_LIMITS.logBytes), secrets, home);
  }

  const newest = newestDump();
  let dump: Buffer | null = null;
  if (draft.includeCrash && newest) {
    const bytes = await readFile(newest.path);
    if (bytes.length <= REPORT_LIMITS.dumpBytes) dump = bytes;
  }

  const manifest: ReportManifest = {
    format: REPORT_FORMAT,
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    os: `windows ${release()} ${process.arch}`,
    gpu: gpuSummary(await app.getGPUInfo('basic')),
    description: draft.description.trim(),
    contact: draft.contact.trim(),
    hasLog: log !== '',
    hasCrash: dump !== null,
    crashAt: newest ? new Date(newest.mtimeMs).toISOString() : null,
    createdAt: new Date().toISOString(),
  };
  return { manifest, settings: scrubText(JSON.stringify(diagnosticSettings(settings), null, 2), secrets, home), log, dump };
}

async function previewReport(draft: ReportDraft): Promise<string | null> {
  try {
    const bundle = await buildBundle(draft);
    // One fixed folder, emptied first, so a preview never leaves an older one behind.
    const dir = join(app.getPath('temp'), 'chickadee-report');
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(bundle.manifest, null, 2));
    await writeFile(join(dir, 'settings.json'), bundle.settings);
    if (bundle.log) await writeFile(join(dir, 'chickadee.log'), bundle.log);
    if (bundle.dump) await writeFile(join(dir, 'crash.dmp'), bundle.dump);
    await shell.openPath(dir);
    return dir;
  } catch (err) {
    console.error('[report] preview', err);
    return null;
  }
}

async function sendReport(draft: ReportDraft): Promise<{ id: string } | { error: ReportSendError }> {
  const url = reportUrl();
  if (!url) return { error: 'not-configured' };
  try {
    const bundle = await buildBundle(draft);
    const form = new FormData();
    form.append('manifest', JSON.stringify(bundle.manifest));
    form.append('settings', bundle.settings);
    if (bundle.log) form.append('log', bundle.log);
    if (bundle.dump) form.append('dump', new Blob([new Uint8Array(bundle.dump)]), 'crash.dmp');
    const res = await fetch(url, { method: 'POST', body: form, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
    if (!res.ok) return { error: sendErrorFor(res.status) };
    const body = (await res.json()) as { id?: unknown };
    if (typeof body.id !== 'string') return { error: 'failed' };
    console.info(`[report] sent ${body.id}`);
    return { id: body.id };
  } catch {
    return { error: 'offline' };
  }
}

export function configureReports(): void {
  handleInvoke('chickadee:report-status', () => reportStatus());
  handleInvoke('chickadee:report-crash-seen', () => markCrashSeen());
  handleInvoke('chickadee:report-preview', (_e, draft: ReportDraft) => previewReport(parseDraft(draft)));
  handleInvoke('chickadee:report-send', (_e, draft: ReportDraft) => sendReport(parseDraft(draft)));
}
