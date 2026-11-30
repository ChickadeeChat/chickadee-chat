import { app, utilityProcess, type UtilityProcess } from 'electron';
import type { KittenChunk, SpeechStatus, VoicePackStatus } from '../ipc/channels';
import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';
import hostPath from './speechHost?modulePath';
import { sanitizePrepareText, sanitizeRenderArgs, type SpeechCall, type SpeechReply } from './speechLogic';
import { createVoicePack, voicePackDir } from './voicePack';
import voicePackManifest from './voicePack.json';
import type { VoicePackManifest } from './voicePackLogic';

interface Pending {
  child: UtilityProcess;
  resolve: (reply: SpeechReply) => void;
  reject: (err: Error) => void;
}

let stopHost: () => Promise<void> = () => Promise.resolve();
/** For a window that closed under host-only: nothing is left to speak, and the engine's memory is not worth holding. */
export const stopSpeechHost = (): Promise<void> => stopHost();

/**
 * Speak-for-me's engine: Kitten nano in a utilityProcess (`speechHost.ts`), so a CPU-bound synthesis never blocks
 * main. One host at a time, forked by the first load and killed on unload, pack removal or quit; a crash rejects what
 * was pending and reads as `failed`. The one owner of the engine's and the pack's state, pushed on every change.
 */
export function configureSpeech(manifest: VoicePackManifest = voicePackManifest): void {
  let host: UtilityProcess | null = null;
  let engine: SpeechStatus['engine'] = 'idle';
  let loading: { gen: number; done: Promise<boolean> } | null = null;
  // Bumped by every stop, so a load still reading the pack forks nothing once unloaded.
  let gen = 0;
  let nextId = 0;
  const pending = new Map<number, Pending>();

  // The last pack status read or reported; an engine change is pushed beside it.
  let pack: VoicePackStatus | null = null;
  const push = (): void => {
    if (pack) pushToRenderer('chickadee:speech-status-changed', { pack, engine });
  };
  const setPack = (next: VoicePackStatus): void => {
    pack = next;
    push();
  };
  const setEngine = (next: SpeechStatus['engine']): void => {
    if (engine === next) return;
    engine = next;
    push();
  };
  const voicePack = createVoicePack(manifest, setPack);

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
        setEngine('failed');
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

  /** Resolves once the host has exited, so its files can be deleted. */
  const stop = (after: 'idle' | 'failed' = 'idle'): Promise<void> => {
    gen += 1;
    const child = host;
    host = null;
    setEngine(after);
    if (!child) return Promise.resolve();
    failPending(child, 'speech host stopped');
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    return child.kill() ? exited : Promise.resolve();
  };

  stopHost = () => stop();

  const load = (): Promise<boolean> => {
    if (engine === 'loaded') return Promise.resolve(true);
    if (loading?.gen === gen) return loading.done;
    const mine = gen;
    const done = (async () => {
      let child: UtilityProcess | null = null;
      try {
        if ((pack = await voicePack.status()).state !== 'ready' || mine !== gen) return false;
        child = host ??= fork();
        setEngine('loading');
        await request(child, { op: 'load', dir: voicePackDir() });
        if (host !== child) return false;
        setEngine('loaded');
        return true;
      } catch (err) {
        if (host !== child) return false;
        console.warn('[speech] load failed', err);
        void stop('failed');
        return false;
      } finally {
        if (loading?.gen === mine) loading = null;
      }
    })();
    loading = { gen: mine, done };
    return done;
  };

  handleInvoke('chickadee:speech-status', async () => ({ pack: (pack = await voicePack.status()), engine }));

  handleInvoke('chickadee:speech-load', load);

  handleInvoke('chickadee:speech-prepare', async (_e, text: unknown): Promise<KittenChunk[]> => {
    const clean = sanitizePrepareText(text);
    if (engine !== 'loaded' || !host || clean === null) return [];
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
    if (engine !== 'loaded' || !host || !args) return null;
    try {
      const reply = await request(host, { op: 'render', phonemes: args[0], length: args[1], voice: args[2], rate: args[3] });
      return 'pcm' in reply ? reply.pcm : null;
    } catch (err) {
      console.warn('[speech] render failed', err);
      return null;
    }
  });

  handleInvoke('chickadee:speech-unload', () => stop());

  handleInvoke('chickadee:voice-pack-download', async () => {
    await voicePack.download();
  });

  handleInvoke('chickadee:voice-pack-remove', async () => {
    await stop();
    setPack(await voicePack.remove());
  });

  app.on('will-quit', () => void stop());
}
