import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  children: [] as unknown[],
  fork: vi.fn(),
  dir: '',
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
  app: { on: vi.fn() },
  utilityProcess: { fork: env.fork },
}));
vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: (...args: unknown[]) => Promise<unknown>) => {
    env.handlers.set(channel, handler);
  },
}));
vi.mock('./speechHost?modulePath', () => ({ default: '/host.js' }));
vi.mock('./voicePack', () => ({ voicePackDir: () => env.dir }));
vi.mock('./voicePack.json', () => ({ default: { files: [{ name: 'pack.bin', bytes: 3, sha256: '' }] } }));

import { configureSpeech } from './speech';

const call = (channel: string, ...args: unknown[]) => env.handlers.get(`chickadee:speech-${channel}`)!({}, ...args);
const child = (i = env.children.length - 1) => env.children[i] as FakeChild;
// The load handler reads the pack directory before it forks, so a fixed tick races the disk: wait for the message.
const sent = (count: number, c?: FakeChild) =>
  vi.waitFor(() => expect((c ?? child())?.sent).toHaveLength(count));

/** Loads the engine, answering the host's load request ok. */
async function loadOk(): Promise<void> {
  const loading = call('load');
  await sent(1);
  const c = child();
  c.reply({ id: c.sent.at(-1)!.id, ok: true });
  expect(await loading).toBe(true);
}

describe('speech IPC', () => {
  beforeEach(() => {
    env.dir = mkdtempSync(join(tmpdir(), 'speech-'));
    env.children.length = 0;
    env.fork.mockReset().mockImplementation(() => {
      const c = new FakeChild();
      env.children.push(c);
      return c;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    configureSpeech();
  });
  afterEach(() => rmSync(env.dir, { recursive: true, force: true }));

  const makeReady = () => writeFileSync(join(env.dir, 'pack.bin'), 'abc');

  it('is false without forking while the pack is not ready', async () => {
    expect(await call('load')).toBe(false);
    expect(env.fork).not.toHaveBeenCalled();
  });

  it('forks once and loads from the pack directory, idempotently', async () => {
    makeReady();
    await loadOk();
    expect(env.fork).toHaveBeenCalledWith('/host.js', [], { serviceName: 'Chickadee speech' });
    expect(child().sent[0]).toMatchObject({ op: 'load', dir: env.dir });
    expect(await call('load')).toBe(true);
    expect(env.fork).toHaveBeenCalledTimes(1);
  });

  it('is false and stops the host when the host fails to load', async () => {
    makeReady();
    const loading = call('load');
    await sent(1);
    child().reply({ id: child().sent[0].id, error: 'no model' });
    expect(await loading).toBe(false);
    expect(child().kill).toHaveBeenCalled();
  });

  it('routes prepare and render by id', async () => {
    makeReady();
    await loadOk();
    const c = child();
    const prepare = call('prepare', 'hello');
    const render = call('render', 'həlˈoʊ.', 5, 'Leo', 1.2);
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
    expect(await call('prepare', 'hello')).toEqual([]);
    expect(await call('render', 'a.', 1, 'Leo')).toBeNull();
    makeReady();
    await loadOk();
    const render = call('render', 'a.', 1, 'Leo');
    await sent(2);
    child().reply({ id: child().sent.at(-1)!.id, error: 'unknown voice: Leo' });
    expect(await render).toBeNull();
  });

  it('rejects pending calls when the host exits, and the next load forks again', async () => {
    makeReady();
    await loadOk();
    const render = call('render', 'a.', 1, 'Leo');
    await sent(2);
    child().emit('exit', 1);
    expect(await render).toBeNull();
    expect(await call('render', 'a.', 1, 'Leo')).toBeNull();
    await loadOk();
    expect(env.fork).toHaveBeenCalledTimes(2);
  });

  it('kills the host on unload', async () => {
    makeReady();
    await loadOk();
    await call('unload');
    expect(child().kill).toHaveBeenCalled();
    expect(await call('prepare', 'hello')).toEqual([]);
  });

  it('never sends bad arguments to the host', async () => {
    makeReady();
    await loadOk();
    expect(await call('prepare', 5)).toEqual([]);
    expect(await call('prepare', '  ')).toEqual([]);
    expect(await call('render', '', 1, 'Leo')).toBeNull();
    expect(await call('render', 'a.', NaN, 'Leo')).toBeNull();
    expect(await call('render', 'a.', 1, 'v'.repeat(40))).toBeNull();
    expect(child().sent).toHaveLength(1);
  });
});
