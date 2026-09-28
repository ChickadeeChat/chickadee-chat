import { beforeAll, describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultSettings } from '@chickadee/shared';
import type { ChickadeeApi } from '../preload/index';

/** What preload asks of `ipcRenderer`, recorded by the mock below. */
const ipc = vi.hoisted(() => ({
  api: null as unknown,
  calls: [] as { kind: 'invoke' | 'send' | 'sendSync' | 'on'; channel: string; args: unknown[] }[],
  listeners: new Map<string, Set<(...args: unknown[]) => void>>(),
}));

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (_key: string, api: unknown) => {
      ipc.api = api;
    },
  },
  ipcRenderer: {
    invoke: (channel: string, ...args: unknown[]) => {
      ipc.calls.push({ kind: 'invoke', channel, args });
      return Promise.resolve();
    },
    send: (channel: string, ...args: unknown[]) => {
      ipc.calls.push({ kind: 'send', channel, args });
    },
    sendSync: (channel: string, ...args: unknown[]) => {
      ipc.calls.push({ kind: 'sendSync', channel, args });
      return null;
    },
    on: (channel: string, listener: (...args: unknown[]) => void) => {
      ipc.calls.push({ kind: 'on', channel, args: [] });
      ipc.listeners.set(channel, (ipc.listeners.get(channel) ?? new Set()).add(listener));
    },
    removeListener: (channel: string, listener: (...args: unknown[]) => void) => {
      ipc.listeners.get(channel)?.delete(listener);
    },
  },
  webFrame: { setZoomFactor: () => undefined },
  webUtils: { getPathForFile: () => '' },
}));

const IPC_DIR = __dirname;
const SRC = join(IPC_DIR, '..');

function read(rel: string): string {
  return readFileSync(join(SRC, rel), 'utf8');
}

function sourcesIn(dir: string): string[] {
  return readdirSync(join(SRC, dir))
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => read(join(dir, f)));
}

/**
 * Parsed from the source rather than imported: channels.ts is type-only, so the
 * channel names do not exist at runtime to assert against.
 */
const DECLARED = [...read('ipc/channels.ts').matchAll(/^ {2}'(chickadee:[a-z-]+)':/gm)].map((m) => m[1]);

const MAIN = sourcesIn('main').join('\n');
const PRELOAD = read('preload/index.ts');

describe('invoke channel table', () => {
  it('declares every channel exactly once', () => {
    expect(DECLARED.length).toBeGreaterThan(0);
    expect(new Set(DECLARED).size).toBe(DECLARED.length);
  });

  it('every declared channel is registered somewhere in main', () => {
    // The type system checks that a registered name EXISTS in the table; only a
    // source scan catches the other direction — a channel declared and invoked
    // but never handled, which fails at runtime as "No handler registered".
    const missing = DECLARED.filter((c) => !MAIN.includes(`'${c}'`));
    expect(missing).toEqual([]);
  });

  it('every declared channel is actually called by preload', () => {
    const unused = DECLARED.filter((c) => !PRELOAD.includes(`'${c}'`));
    expect(unused).toEqual([]);
  });

  it('main registers invoke handlers only through the typed wrapper', () => {
    // Matching a LITERAL channel: the wrapper itself calls ipcMain.handle with a
    // variable, while a raw registration is exactly the unchecked string this
    // table exists to remove.
    expect(MAIN.match(/ipcMain\.handle\(\s*'/g) ?? []).toEqual([]);
  });

  it('preload reaches main only through the typed invoke', () => {
    expect(PRELOAD.match(/ipcRenderer\.invoke\(\s*'/g) ?? []).toEqual([]);
  });
});

type Member = (...args: unknown[]) => unknown;

/** Every function on the bridge, by its dotted path. */
function membersOf(node: object, prefix = ''): [string, Member][] {
  return Object.entries(node).flatMap(([key, value]): [string, Member][] => {
    if (typeof value === 'function') return [[prefix + key, value as Member]];
    if (value && typeof value === 'object' && !Array.isArray(value)) return membersOf(value, `${prefix}${key}.`);
    return [];
  });
}

/** Main pushing an event: every listener preload registered on the channel. */
function emit(channel: string, ...args: unknown[]): void {
  for (const listener of ipc.listeners.get(channel) ?? []) listener({}, ...args);
}

const bridge = (): ChickadeeApi => ipc.api as ChickadeeApi;

/** The members that never leave the renderer process. */
const LOCAL = ['getPathForFile', 'setZoomFactor'];

describe('the preload bridge', () => {
  let atLoad: typeof ipc.calls = [];
  /** What each member sent when called once with sentinel arguments. */
  const made = new Map<string, typeof ipc.calls>();

  beforeAll(async () => {
    await import('../preload/index');
    atLoad = ipc.calls.splice(0);
    for (const [path, fn] of membersOf(bridge())) {
      const out = fn('a0', 'a1', 'a2', 'a3');
      // A subscription hands back its unsubscribe, and a sentinel is no listener.
      if (typeof out === 'function') out();
      made.set(path, ipc.calls.splice(0));
    }
  });

  const reached = (kind: string): string[] =>
    [...made.values()].flat().filter((call) => call.kind === kind).map((call) => call.channel);

  it('reads the persisted settings once, at load, falling back to the defaults', () => {
    expect(atLoad).toEqual([{ kind: 'sendSync', channel: 'chickadee:get-settings', args: [] }]);
    expect(bridge().settings).toEqual(defaultSettings());
  });

  it('makes exactly one IPC call from every member but the local ones', () => {
    const counts = Object.fromEntries([...made].map(([path, calls]) => [path, calls.length]));
    const expected = Object.fromEntries([...made.keys()].map((path) => [path, LOCAL.includes(path) ? 0 : 1]));
    expect(counts).toEqual(expected);
  });

  // A member wired to a sibling with the same signature compiles fine; here it
  // shows as one channel reached twice and another never.
  it('reaches each declared invoke channel from exactly one member', () => {
    expect(reached('invoke').sort()).toEqual([...DECLARED].sort());
  });

  it('reaches a distinct channel from every event and send member, each one main names', () => {
    for (const kind of ['on', 'send']) {
      const channels = reached(kind);
      expect(channels.length).toBeGreaterThan(0);
      expect(new Set(channels).size).toBe(channels.length);
      expect(channels.filter((c) => !MAIN.includes(`'${c}'`))).toEqual([]);
    }
  });

  it('forwards arguments in order', () => {
    const dock = { width: 420, min: 300, max: 560, panelCount: 1 };
    void bridge().fileTransfer.beginBatchFileSave('batch', 'file', 'name.txt', 'sub');
    bridge().windowControls.setCompact(true, dock);
    bridge().chatHistory.save('space', 'room', []);
    expect(ipc.calls.splice(0)).toEqual([
      { kind: 'invoke', channel: 'chickadee:begin-batch-file-save', args: ['batch', 'file', 'name.txt', 'sub'] },
      { kind: 'send', channel: 'chickadee:window-set-compact', args: [true, dock] },
      { kind: 'send', channel: 'chickadee:chat-history-save', args: ['space', 'room', []] },
    ]);
  });

  it('relays a pushed payload to the listener until it unsubscribes', () => {
    const got: unknown[] = [];
    const offUpdate = bridge().update.onAvailable((update) => got.push(update));
    const offVisible = bridge().onWindowVisibilityChange((visible) => got.push(visible));
    emit('chickadee:update-available', { version: '1.2.3', releaseNotes: null });
    emit('chickadee:window-visibility', false);
    offUpdate();
    offVisible();
    emit('chickadee:update-available', { version: '9.9.9', releaseNotes: null });
    emit('chickadee:window-visibility', true);
    expect(got).toEqual([{ version: '1.2.3', releaseNotes: null }, false]);
    ipc.calls.length = 0;
  });
});
