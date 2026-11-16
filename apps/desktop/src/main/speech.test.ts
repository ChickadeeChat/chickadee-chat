import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpeechStatus } from '../ipc/channels';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  children: [] as unknown[],
  fork: vi.fn(),
  push: vi.fn(),
  fetch: vi.fn(),
  userData: '',
}));

class FakeChild extends EventEmitter {
  sent: { id: number; op: string }[] = [];
  postMessage = vi.fn((m: { id: number; op: string }) => this.sent.push(m));
  kill = vi.fn(() => {
    this.emit('exit', 0);
    return true;
  });
  reply(reply: unknown) {
    this.emit('message', reply);
  }
}

vi.mock('electron', () => ({
  app: { on: vi.fn(), getPath: () => env.userData },
  net: { fetch: env.fetch },
  utilityProcess: { fork: env.fork },
}));
vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
    env.handlers.set(channel, handler);
  },
}));
vi.mock('./mainWindow', () => ({ pushToRenderer: env.push }));
vi.mock('./speechHost?modulePath', () => ({ default: '/host.js' }));

import { configureSpeech } from './speech';
import { voicePackDir } from './voicePack';
import { PACK_STAMP, packStamp } from './voicePackLogic';

const PACK = 'abc';
const manifest = { files: [{ name: 'pack.bin', bytes: PACK.length, sha256: createHash('sha256').update(PACK).digest('hex') }] };

const call = (channel: string, ...args: unknown[]) => env.handlers.get(`chickadee:${channel}`)!({}, ...args);
const child = (i = env.children.length - 1) => env.children[i] as FakeChild;
const pushed = (): SpeechStatus[] => env.push.mock.calls.map(([, status]) => status as SpeechStatus);
const lastPushed = (): SpeechStatus | undefined => pushed().at(-1);
// The load handler reads the pack directory before it forks, so a fixed tick races the disk: wait for the message.
const sent = (count: number, c?: FakeChild) =>
  vi.waitFor(() => expect((c ?? child())?.sent).toHaveLength(count));

/** Loads the engine, answering the host's load request ok. */
async function loadOk(): Promise<void> {
  const loading = call('speech-load');
  await sent(1);
  const c = child();
  c.reply({ id: c.sent.at(-1)!.id, ok: true });
  expect(await loading).toBe(true);
}

describe('speech IPC', () => {
  beforeEach(() => {
    env.userData = mkdtempSync(join(tmpdir(), 'speech-'));
    env.children.length = 0;
    env.push.mockReset();
    env.fetch.mockReset();
    env.fork.mockReset().mockImplementation(() => {
      const c = new FakeChild();
      env.children.push(c);
      return c;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureSpeech(manifest);
  });
  afterEach(() => rmSync(env.userData, { recursive: true, force: true }));

  const makeReady = () => {
    mkdirSync(voicePackDir(), { recursive: true });
    writeFileSync(join(voicePackDir(), 'pack.bin'), PACK);
    writeFileSync(join(voicePackDir(), PACK_STAMP), packStamp(manifest));
  };

  it('is false without forking while the pack is not ready', async () => {
    expect(await call('speech-load')).toBe(false);
    expect(env.fork).not.toHaveBeenCalled();
    expect((await call('speech-status')) as SpeechStatus).toMatchObject({ engine: 'idle' });
  });

  it('forks once and loads from the pack directory, idempotently', async () => {
    makeReady();
    await loadOk();
    expect(env.fork).toHaveBeenCalledWith('/host.js', [], { serviceName: 'Chickadee speech' });
    expect(child().sent[0]).toMatchObject({ op: 'load', dir: voicePackDir() });
    expect(await call('speech-load')).toBe(true);
    expect(env.fork).toHaveBeenCalledTimes(1);
  });

  it('answers the pack and the engine together', async () => {
    expect(await call('speech-status')).toEqual({ pack: { state: 'missing', bytes: 3, received: 0 }, engine: 'idle' });
    makeReady();
    await loadOk();
    expect(await call('speech-status')).toEqual({ pack: { state: 'ready', bytes: 3, received: 3 }, engine: 'loaded' });
  });

  it('pushes loading, then loaded, then idle on unload', async () => {
    makeReady();
    await loadOk();
    expect(pushed().map((s) => s.engine)).toEqual(['loading', 'loaded']);
    await call('speech-unload');
    expect(lastPushed()).toMatchObject({ pack: { state: 'ready' }, engine: 'idle' });
  });

  it('pushes failed when the host fails to load, and stops it', async () => {
    makeReady();
    const loading = call('speech-load');
    await sent(1);
    child().reply({ id: child().sent[0].id, error: 'no model' });
    expect(await loading).toBe(false);
    expect(child().kill).toHaveBeenCalled();
    expect(lastPushed()?.engine).toBe('failed');
  });

  it('pushes failed when the host exits on its own, and a later load forks again', async () => {
    makeReady();
    await loadOk();
    child().emit('exit', 1);
    expect(lastPushed()?.engine).toBe('failed');
    expect((await call('speech-status')) as SpeechStatus).toMatchObject({ engine: 'failed' });
    const again = call('speech-load');
    await vi.waitFor(() => expect(env.fork).toHaveBeenCalledTimes(2));
    await sent(1);
    child().reply({ id: child().sent[0]!.id, ok: true });
    expect(await again).toBe(true);
    expect(lastPushed()?.engine).toBe('loaded');
  });

  it('forks nothing when an unload lands while a load checks the pack', async () => {
    makeReady();
    const loading = call('speech-load');
    await call('speech-unload');
    expect(await loading).toBe(false);
    expect(env.fork).not.toHaveBeenCalled();
    expect((await call('speech-status')) as SpeechStatus).toMatchObject({ engine: 'idle' });
  });

  it.fails('a load asked for after that unload forks its own host', async () => {
    makeReady();
    void call('speech-load');
    await call('speech-unload');
    const wanted = call('speech-load');
    await vi.waitFor(() => expect(env.children).toHaveLength(1), { timeout: 300 });
    child().reply({ id: child().sent[0]!.id, ok: true });
    expect(await wanted).toBe(true);
  });

  it('reads an unload while the host loads as idle, not failed', async () => {
    makeReady();
    const loading = call('speech-load');
    await sent(1);
    await call('speech-unload');
    expect(await loading).toBe(false);
    expect(lastPushed()?.engine).toBe('idle');
  });

  it('routes prepare and render by id', async () => {
    makeReady();
    await loadOk();
    const c = child();
    const prepare = call('speech-prepare', 'hello');
    const render = call('speech-render', 'həlˈoʊ.', 5, 'Leo', 1.2);
    await sent(3, c);
    const [p, r] = c.sent.slice(1);
    expect(p).toMatchObject({ op: 'prepare', text: 'hello' });
    expect(r).toMatchObject({ op: 'render', phonemes: 'həlˈoʊ.', length: 5, voice: 'Leo', rate: 1.2 });
    const pcm = Float32Array.of(0.5);
    c.reply({ id: r.id, pcm });
    c.reply({ id: p.id, chunks: [{ phonemes: 'x.', length: 1 }] });
    expect(await prepare).toEqual([{ phonemes: 'x.', length: 1 }]);
    expect(await render).toBe(pcm);
  });

  it('answers empty before a load, and turns a host error into empty', async () => {
    expect(await call('speech-prepare', 'hello')).toEqual([]);
    expect(await call('speech-render', 'a.', 1, 'Leo')).toBeNull();
    makeReady();
    await loadOk();
    const render = call('speech-render', 'a.', 1, 'Leo');
    await sent(2);
    child().reply({ id: child().sent.at(-1)!.id, error: 'unknown voice: Leo' });
    expect(await render).toBeNull();
  });

  it('rejects pending calls when the host exits', async () => {
    makeReady();
    await loadOk();
    const render = call('speech-render', 'a.', 1, 'Leo');
    await sent(2);
    child().emit('exit', 1);
    expect(await render).toBeNull();
    expect(await call('speech-render', 'a.', 1, 'Leo')).toBeNull();
  });

  it('kills the host on unload', async () => {
    makeReady();
    await loadOk();
    await call('speech-unload');
    expect(child().kill).toHaveBeenCalled();
    expect(await call('speech-prepare', 'hello')).toEqual([]);
  });

  it('never sends bad arguments to the host', async () => {
    makeReady();
    await loadOk();
    expect(await call('speech-prepare', 5)).toEqual([]);
    expect(await call('speech-prepare', '  ')).toEqual([]);
    expect(await call('speech-render', '', 1, 'Leo')).toBeNull();
    expect(await call('speech-render', 'a.', NaN, 'Leo')).toBeNull();
    expect(await call('speech-render', 'a.', 1, 'v'.repeat(40))).toBeNull();
    expect(child().sent).toHaveLength(1);
  });

  it('pushes the download with the engine beside it', async () => {
    env.fetch.mockImplementation(async () => new Response(PACK));
    await call('voice-pack-download');
    expect(lastPushed()).toEqual({ pack: { state: 'ready', bytes: 3, received: 3 }, engine: 'idle' });
  });

  it('removes the pack only once the host has exited', async () => {
    makeReady();
    await loadOk();
    const c = child();
    c.kill.mockImplementation(() => true);
    const removing = call('voice-pack-remove');
    await vi.waitFor(() => expect(c.kill).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(existsSync(join(voicePackDir(), 'pack.bin'))).toBe(true);
    c.emit('exit', 0);
    await removing;
    expect(existsSync(join(voicePackDir(), 'pack.bin'))).toBe(false);
    expect(lastPushed()).toEqual({ pack: { state: 'missing', bytes: 3, received: 0 }, engine: 'idle' });
  });
});
