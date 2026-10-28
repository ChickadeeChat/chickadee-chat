import { createWriteStream, openSync, renameSync, rmSync, statSync, type WriteStream } from 'node:fs';

const LOG_FILE_MAX_BYTES = 1024 * 1024;

export interface RotatingLog {
  write(line: string): void;
  end(): void;
}

function openStream(path: string): WriteStream {
  // Opened synchronously, so the file exists before the first write and a rotation can rename it at once.
  const stream = createWriteStream(path, { fd: openSync(path, 'a') });
  // Logging must never throw into the app, and a log error cannot be logged.
  stream.on('error', () => {});
  return stream;
}

/** An append-only log, rotated at `maxBytes` to `rotatedPath` so it is two files at most; `end()` is final. Throws if the file cannot be opened. */
export function openRotatingLog(path: string, rotatedPath: string, maxBytes: number = LOG_FILE_MAX_BYTES): RotatingLog {
  let stream: WriteStream | null = openStream(path);
  let size = statSync(path).size;
  return {
    write(line) {
      if (!stream) return;
      const bytes = Buffer.byteLength(line) + 1;
      // Strict `>`: a line that exactly fills the file fits. An empty file never rotates: that would only drop the older one.
      if (size > 0 && size + bytes > maxBytes) {
        try {
          rmSync(rotatedPath, { force: true });
          // Node opens files with delete sharing, so Windows renames the file under its open stream; queued writes land in it.
          renameSync(path, rotatedPath);
          const next = openStream(path);
          stream.end();
          stream = next;
        } catch {
          // Something holds the rotated file open: keep appending, and try again after another maxBytes.
        }
        size = 0;
      }
      stream.write(`${line}\n`);
      size += bytes;
    },
    end() {
      stream?.end();
      stream = null;
    },
  };
}
