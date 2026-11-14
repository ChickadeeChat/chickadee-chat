import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeConfig {
  port: number;
  hosted: { serves: (spaceId: string) => boolean; seed: { id: string; ownerId?: string }[] };
}

const env = vi.hoisted(() => ({
  settings: { spaces: [] as { id: string; ownerId?: string; hosted?: true }[], hostPort: 0 },
  /** Error code a bind to this port rejects with; absent = binds. */
  busy: new Map<number, string>(),
  started: [] as { config: FakeConfig; close: ReturnType<typeof vi.fn> }[],
  push: vi.fn(),
}));

vi.mock('./ipcHandle', () => ({ handleInvoke: vi.fn() }));
vi.mock('./mainWindow', () => ({ pushToRenderer: env.push }));
vi.mock('./settings', () => ({ getSettings: () => env.settings }));
vi.mock('@chickadee/signaling/embed', () => ({
  startSignalingServer: (config: FakeConfig) => {
    const code = env.busy.get(config.port);
    const close = vi.fn(() => Promise.resolve());
    env.started.push({ config, close });
    return {
      port: config.port,
      ready: code ? Promise.reject(Object.assign(new Error(`listen ${code}`), { code })) : Promise.resolve(),
      close,
    };
  },
}));

import { reconcileHosting } from './localSignaling';

const host = (...ids: string[]) => {
  env.settings.spaces = ids.map((id) => ({ id, ownerId: `owner-${id}`, hosted: true as const }));
};
const ports = () => env.started.map((s) => s.config.port);

beforeEach(() => {
  env.busy.clear();
  env.settings.hostPort = 0;
  host();
});

afterEach(async () => {
  host();
  await reconcileHosting();
  env.started.length = 0;
  env.push.mockClear();
});

describe('reconcileHosting', () => {
  it('does not start while no Space is hosted', async () => {
    const status = await reconcileHosting();
    expect(status.running).toBe(false);
    expect(env.started).toHaveLength(0);
  });

  it('starts for a hosted Space, seeded with it and serving only hosted ids', async () => {
    host('a');
    const status = await reconcileHosting();
    expect(status).toMatchObject({ running: true, port: 28_080, error: null });
    const { hosted } = env.started[0]!.config;
    expect(hosted.seed).toEqual([{ id: 'a', ownerId: 'owner-a' }]);
    expect(hosted.serves('a')).toBe(true);
    expect(hosted.serves('b')).toBe(false);
  });

  it('stops when the last hosted Space is unmarked', async () => {
    host('a');
    await reconcileHosting();
    host();
    const status = await reconcileHosting();
    expect(status.running).toBe(false);
    expect(env.started[0]!.close).toHaveBeenCalled();
  });

  it('restarts on a changed saved port', async () => {
    host('a');
    await reconcileHosting();
    env.settings.hostPort = 30_000;
    const status = await reconcileHosting();
    expect(status).toMatchObject({ running: true, port: 30_000 });
    expect(env.started[0]!.close).toHaveBeenCalled();
  });

  it('fails honestly on a saved port in use, trying no other', async () => {
    env.settings.hostPort = 30_000;
    env.busy.set(30_000, 'EADDRINUSE');
    host('a');
    const status = await reconcileHosting();
    expect(status).toMatchObject({ running: false, error: 'Port 30000 is in use' });
    expect(ports()).toEqual([30_000]);
  });

  it('walks to the next candidate when no port is chosen yet', async () => {
    env.busy.set(28_080, 'EADDRINUSE');
    host('a');
    const status = await reconcileHosting();
    expect(status).toMatchObject({ running: true, port: 28_081 });
    expect(ports()).toEqual([28_080, 28_081]);
  });

  it('pushes a status once, not on every call', async () => {
    host('a');
    await reconcileHosting();
    await reconcileHosting();
    expect(env.push).toHaveBeenCalledTimes(1);
  });
});
