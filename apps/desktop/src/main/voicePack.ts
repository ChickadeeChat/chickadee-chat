import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, net } from 'electron';
import type { VoicePackStatus } from '../ipc/channels';
import { voicePackUrl } from './config';
import { createPartSink } from './partSink';
import { fileUrl, PACK_STAMP, packStamp, packState, strayFiles, totalBytes, type VoicePackFile, type VoicePackManifest } from './voicePackLogic';

const PROGRESS_INTERVAL_MS = 250;
// No byte for this long fails the download, which a silent server would otherwise leave `downloading` until restart.
const STALL_MS = 30_000;
const DOWNLOAD_FAILED = 'Download failed. Check your connection and try again.';

// A body that stops mid-stream never rejects on the abort signal, so the wait itself is raced.
function stalls<T>(wait: Promise<T>, file: VoicePackFile): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${file.name}: stalled`)), STALL_MS);
  });
  return Promise.race([wait, stalled]).finally(() => clearTimeout(timer));
}

/** Where the pack lives; the engine reads its files from here. */
export function voicePackDir(): string {
  return join(app.getPath('userData'), 'voice-pack');
}

export interface VoicePack {
  status(): Promise<VoicePackStatus>;
  /** One shared download however often it is asked for; progress and the result also go to `onChange`. */
  download(): Promise<VoicePackStatus>;
  /** The engine must have exited first: it holds the pack's native runtime open. */
  remove(): Promise<VoicePackStatus>;
}

export function createVoicePack(manifest: VoicePackManifest, onChange: (status: VoicePackStatus) => void): VoicePack {
  const dir = voicePackDir();
  const bytes = totalBytes(manifest);
  const digests = new Map<string, Hash>();
  let running: Promise<VoicePackStatus> | null = null;
  let received = 0;
  let lastPush = 0;

  // The digest was fed per chunk, so a mismatch throws before the rename and no final file appears.
  const sink = createPartSink(async (name, partPath, finalPath) => {
    const expected = manifest.files.find((file) => file.name === name)?.sha256;
    if (digests.get(name)?.digest('hex') !== expected) throw new Error(`${name}: hash mismatch`);
    await rename(partPath, finalPath);
  });

  const scan = async (): Promise<Map<string, number>> => {
    const onDisk = new Map<string, number>();
    for (const name of await readdir(dir).catch(() => [])) {
      const info = await stat(join(dir, name)).catch(() => null);
      if (info?.isFile()) onDisk.set(name, info.size);
    }
    return onDisk;
  };

  const status = async (): Promise<VoicePackStatus> => {
    if (running) return { state: 'downloading', bytes, received };
    const stamp = await readFile(join(dir, PACK_STAMP), 'utf8').catch(() => '');
    const state = packState(manifest, await scan(), stamp);
    return { state, bytes, received: state === 'ready' ? bytes : 0 };
  };

  const hashFile = async (path: string): Promise<string> => {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
    return hash.digest('hex');
  };

  const push = (force = false): void => {
    const now = Date.now();
    if (!force && now - lastPush < PROGRESS_INTERVAL_MS) return;
    lastPush = now;
    onChange({ state: 'downloading', bytes, received });
  };

  async function fetchFile(file: VoicePackFile): Promise<void> {
    const abort = new AbortController();
    const before = received;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let opened = false;
    try {
      const res = await stalls(net.fetch(fileUrl(voicePackUrl(), file), { signal: abort.signal }), file);
      if (!res.ok || !res.body) throw new Error(`${file.name}: HTTP ${res.status}`);
      const digest = createHash('sha256');
      digests.set(file.name, digest);
      if (!sink.open(file.name, join(dir, file.name))) throw new Error(`${file.name}: already being written`);
      opened = true;
      reader = res.body.getReader();
      for (;;) {
        const { done, value } = await stalls(reader.read(), file);
        if (done) break;
        if (received - before + value.length > file.bytes) throw new Error(`${file.name}: larger than listed`);
        digest.update(value);
        await sink.write(file.name, value);
        received += value.length;
        push();
      }
      await sink.end(file.name);
    } catch (err) {
      abort.abort();
      void reader?.cancel().catch(() => {});
      if (opened) await sink.abort(file.name);
      received = before;
      throw err;
    }
  }

  async function download(): Promise<VoicePackStatus> {
    try {
      await mkdir(dir, { recursive: true });
      // Gone first, so an update cut short never reads as the pack it was replacing.
      await rm(join(dir, PACK_STAMP), { force: true });
      const names = await scan();
      await Promise.all(strayFiles(manifest, [...names.keys()]).map((name) => rm(join(dir, name), { force: true })));
      received = 0;
      const stale: VoicePackFile[] = [];
      for (const file of manifest.files) {
        if (names.get(file.name) === file.bytes && (await hashFile(join(dir, file.name))) === file.sha256) received += file.bytes;
        else stale.push(file);
      }
      for (const file of stale) await fetchFile(file);
      await writeFile(join(dir, PACK_STAMP), packStamp(manifest));
      running = null;
      const done = await status();
      onChange(done);
      return done;
    } catch (err) {
      console.warn('[voice-pack] download failed:', err);
      running = null;
      const failed: VoicePackStatus = { state: 'missing', bytes, received: 0, error: DOWNLOAD_FAILED };
      onChange(failed);
      return failed;
    }
  }

  return {
    status,
    download: () => {
      if (!running) {
        lastPush = 0;
        running = download();
      }
      return running;
    },
    remove: async () => {
      if (running) return status();
      for (const name of await readdir(dir).catch(() => [])) await rm(join(dir, name), { recursive: true, force: true });
      return status();
    },
  };
}
