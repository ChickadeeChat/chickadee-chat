import { createWriteStream, mkdirSync, readdirSync, renameSync, rmSync, statSync, type WriteStream } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { format } from 'node:util';
import { app, crashReporter } from 'electron';
import {
  DUMPS_KEPT,
  dumpsToPrune,
  formatLogLine,
  parseRendererLines,
  shouldRotate,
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
