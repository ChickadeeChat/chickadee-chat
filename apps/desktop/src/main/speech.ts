import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { app, utilityProcess, type UtilityProcess } from 'electron';
import type { KittenChunk } from '../ipc/channels';
import { handleInvoke } from './ipcHandle';
import hostPath from './speechHost?modulePath';
import { sanitizePrepareText, sanitizeRenderArgs, type SpeechCall, type SpeechReply } from './speechLogic';
import { voicePackDir } from './voicePack';
import voicePackManifest from './voicePack.json';
import { packState } from './voicePackLogic';

interface Pending {
  child: UtilityProcess;
  resolve: (reply: SpeechReply) => void;
  reject: (err: Error) => void;
}

/**
 * Speak-for-me's engine: Kitten nano in a utilityProcess (`speechHost.ts`), so a CPU-bound synthesis never blocks
 * main. One host at a time, forked by the first load and killed on unload or quit; a crash rejects what was pending.
 */
export function configureSpeech(): void {
  let host: UtilityProcess | null = null;
  let loaded = false;
  let loading: Promise<boolean> | null = null;
  let nextId = 0;
  const pending = new Map<number, Pending>();

  const failPending = (child: UtilityProcess, why: string): void => {
    for (const [id, p] of pending) {
      if (p.child !== child) continue;
      pending.delete(id);
      p.reject(new Error(why));
    }
  };

  const fork = (): UtilityProcess => {
    const child = utilityProcess.fork(hostPath, [], { serviceName: 'Chickadee speech' });
    child.on('message', (reply: SpeechReply) => {
      const p = pending.get(reply.id);
      if (!p) return;
      pending.delete(reply.id);
      if ('error' in reply) p.reject(new Error(reply.error));
      else p.resolve(reply);
    });
    child.on('exit', (code) => {
      if (host === child) {
        host = null;
        loaded = false;
      }
      failPending(child, `speech host exited (${code})`);
    });
    return child;
  };

  const request = (child: UtilityProcess, call: SpeechCall): Promise<SpeechReply> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { child, resolve, reject });
      child.postMessage({ id, ...call });
    });

  const stop = (): void => {
    const child = host;
    host = null;
    loaded = false;
    if (!child) return;
    failPending(child, 'speech host stopped');
    child.kill();
  };

  const packReady = async (): Promise<boolean> => {
    const onDisk = new Map<string, number>();
    for (const file of voicePackManifest.files) {
      const info = await stat(join(voicePackDir(), file.name)).catch(() => null);
      if (info?.isFile()) onDisk.set(file.name, info.size);
    }
    return packState(voicePackManifest, onDisk) === 'ready';
  };

  const load = (): Promise<boolean> => {
    if (loaded) return Promise.resolve(true);
    loading ??= (async () => {
      try {
        if (!(await packReady())) return false;
        const child = (host ??= fork());
        await request(child, { op: 'load', dir: voicePackDir() });
        loaded = host === child;
        return loaded;
      } catch (err) {
        console.warn('[speech] load failed', err);
        stop();
        return false;
      } finally {
        loading = null;
      }
    })();
    return loading;
  };

  handleInvoke('chickadee:speech-load', load);

  handleInvoke('chickadee:speech-prepare', async (_e, text: unknown): Promise<KittenChunk[]> => {
    const clean = sanitizePrepareText(text);
    if (!loaded || !host || clean === null) return [];
    try {
      const reply = await request(host, { op: 'prepare', text: clean });
      return 'chunks' in reply ? reply.chunks : [];
    } catch (err) {
      console.warn('[speech] prepare failed', err);
      return [];
    }
  });

  handleInvoke('chickadee:speech-render', async (_e, phonemes: unknown, length: unknown, voice: unknown, rate: unknown) => {
    const args = sanitizeRenderArgs(phonemes, length, voice, rate);
    if (!loaded || !host || !args) return null;
    try {
      const reply = await request(host, { op: 'render', phonemes: args[0], length: args[1], voice: args[2], rate: args[3] });
      return 'pcm' in reply ? reply.pcm : null;
    } catch (err) {
      console.warn('[speech] render failed', err);
      return null;
    }
  });

  handleInvoke('chickadee:speech-unload', async () => stop());

  app.on('will-quit', stop);
}
