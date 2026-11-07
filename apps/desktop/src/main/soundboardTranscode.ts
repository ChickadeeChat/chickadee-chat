import { readFile, stat, writeFile } from 'node:fs/promises';
import type { TranscodeProfile } from '../ipc/channels';
import { handleSend } from './ipcHandle';
import { getMainWindow, pushToRenderer } from './mainWindow';

// decodeAudioData decodes the WHOLE file (~11.5 MB per minute per channel at 48 kHz) in the call's renderer.
const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const TRANSCODE_TIMEOUT_MS = 30_000;

/** An error whose message is user copy; anything else is logged and shown as a generic failure. */
export class ImportError extends Error {}

export function importErrorMessage(err: unknown): string {
  if (err instanceof ImportError) return err.message;
  console.error('import failed', err);
  return "Couldn't import this file.";
}

export interface TranscodeResult {
  outputPath: string;
  durationMs: number;
}

interface Pending {
  resolve: (value: { mp3: Uint8Array; durationMs: number }) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<number, Pending>();
let nextId = 1;

/**
 * The renderer does the work (Chromium decodes, `lib/clipTranscode.ts` encodes a
 * deterministic MP3), so the output bytes, and the content hash taken of them, are
 * a pure function of the decoded audio and the profile. See `lib/clipProcess.ts`.
 */
export async function transcodeClip(
  inputPath: string,
  outputPath: string,
  profile: TranscodeProfile,
): Promise<TranscodeResult> {
  if ((await stat(inputPath)).size > MAX_INPUT_BYTES) throw new ImportError('File is too large to import (max 16 MB).');
  const bytes = await readFile(inputPath);
  if (!getMainWindow()) throw new ImportError('The app window is not available.');

  const id = nextId++;
  const reply = new Promise<{ mp3: Uint8Array; durationMs: number }>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new ImportError('Transcoding timed out.'));
    }, TRANSCODE_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
  });
  pushToRenderer('chickadee:transcode-request', id, bytes, profile);

  const { mp3, durationMs } = await reply;
  await writeFile(outputPath, mp3);
  return { outputPath, durationMs };
}

export function configureTranscode(): void {
  handleSend('chickadee:transcode-result', (_e, id: unknown, result: unknown) => {
    const entry = typeof id === 'number' ? pending.get(id) : undefined;
    if (!entry || !result || typeof result !== 'object') return;
    const { mp3, durationMs, error } = result as { mp3?: unknown; durationMs?: unknown; error?: unknown };
    if (typeof error === 'string') {
      settle(id as number, entry).reject(new ImportError(error));
    } else if (mp3 instanceof Uint8Array && typeof durationMs === 'number' && Number.isFinite(durationMs)) {
      settle(id as number, entry).resolve({ mp3, durationMs });
    }
  });
}

function settle(id: number, entry: Pending): Pending {
  clearTimeout(entry.timer);
  pending.delete(id);
  return entry;
}
