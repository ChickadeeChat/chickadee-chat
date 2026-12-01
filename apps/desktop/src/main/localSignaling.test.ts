import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { withFingerprint } from '@chickadee/shared';
import { mintHostTls } from './hostTlsLogic';
import { mintIdentity } from './identityLogic';

/** A hosted address as members get it, naming the test certificate's fingerprint. */
const fp = (url: string): string => withFingerprint(url, 'F'.repeat(43));

interface FakeConfig {
  port: number;
  hosted: { serves: (spaceId: string) => boolean; joined?: (address: string) => void; standby?: (spaceId: string) => Promise<boolean>; changed?: (spaceId: string) => void };
}

const env = vi.hoisted(() => ({
  settings: { userId: 'me'.padEnd(43, 'e'), identitySeed: '', spaces: [] as { id: string; ownerId?: string; hosted?: true; bannedUsers?: { userId: string; nameBox: string }[]; locked?: boolean; rooms?: never[] }[], hostPort: 0, hostPortMapping: true, hostAddress: '', hostOnly: false, hostTls: { cert: 'CERT', key: 'KEY', fp: 'F'.repeat(43) } },
  routePrint: vi.fn(async () => ''),
  /** Error code a bind to this port rejects with; absent = binds. */
  busy: new Map<number, string>(),
  started: [] as { config: FakeConfig; close: ReturnType<typeof vi.fn>; seed: ReturnType<typeof vi.fn>; drop: ReturnType<typeof vi.fn>; forget: ReturnType<typeof vi.fn>; snapshot: ReturnType<typeof vi.fn>; setFallbacks: ReturnType<typeof vi.fn> }[],
  push: vi.fn(),
  trayStatus: vi.fn(),
  window: null as object | null,
  save: vi.fn(),
  /** What the fake server answers `snapshot` with, per Space. */
  snapshots: new Map<string, unknown>(),
  v6: [] as { address: string; family: string; internal: boolean; cidr: string; scopeid?: number }[],
  mapper: { open: vi.fn(), renew: vi.fn(), close: vi.fn(), probe: vi.fn() },
  awakeStart: vi.fn(() => 7),
  awakeStop: vi.fn(),
}));

vi.mock('electron', () => ({ powerSaveBlocker: { start: env.awakeStart, stop: env.awakeStop } }));

vi.mock('./ipcHandle', () => ({ handleInvoke: vi.fn() }));
vi.mock('./mainWindow', () => ({ pushToRenderer: env.push, getMainWindow: () => env.window }));
vi.mock('./portMapping', () => ({ createPortMapper: () => env.mapper, realTransport: { routePrint: () => env.routePrint() } }));
vi.mock('node:os', () => ({
  networkInterfaces: () => ({
    Ethernet: [{ address: '192.168.2.5', family: 'IPv4', internal: false }, ...env.v6],
    'vEthernet (WSL)': [{ address: '172.25.0.1', family: 'IPv4', internal: false }],
  }),
}));
vi.mock('./tray', () => ({ setTrayStatus: env.trayStatus }));
vi.mock('./config', () => ({ stunUrls: () => [] }));
vi.mock('./settings', () => ({ getSettings: () => env.settings, saveSettings: env.save }));
vi.mock('@chickadee/signaling/embed', () => ({
  startSignalingServer: (config: FakeConfig) => {
    const code = env.busy.get(config.port);
    const close = vi.fn(() => Promise.resolve());
    const seed = vi.fn();
    const drop = vi.fn();
    const forget = vi.fn();
    const snapshot = vi.fn((id: string) => env.snapshots.get(id) ?? null);
    const setFallbacks = vi.fn();
    env.started.push({ config, close, seed, drop, forget, snapshot, setFallbacks });
    return {
      port: config.port,
      ready: code ? Promise.reject(Object.assign(new Error(`listen ${code}`), { code })) : Promise.resolve(),
      close,
      seed,
      drop,
      forget,
      snapshot,
      setFallbacks,
    };
  },
}));

import { probeReach, reconcileHosting, releaseBeforeQuit, resumeHosting, servedSnapshots, syncServedRecords, touchesHosting } from './localSignaling';
import type { PortMappingResult } from './portMapping';

type Mapping = PortMappingResult;
const PUBLIC: Mapping = { mapped: true, externalPort: 28_080, address: '203.0.113.7' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Makes the next mapper.open() hang until the returned function settles it. */
function pendingOpen(): (result: Mapping) => void {
  let settle!: (result: Mapping) => void;
  env.mapper.open.mockImplementation(() => new Promise<Mapping>((resolve) => (settle = resolve)));
  return (result) => settle(result);
}
const lastPushed = () => env.push.mock.calls.at(-1)?.[1];

const host = (...ids: string[]) => {
  env.settings.spaces = ids.map((id) => ({ id, ownerId: `owner-${id}`, hosted: true as const }));
};
const ports = () => env.started.map((s) => s.config.port);

beforeEach(() => {
  env.busy.clear();
  env.settings.hostPort = 0;
  env.settings.hostPortMapping = true;
  env.settings.hostAddress = '';
  env.settings.hostOnly = false;
  env.awakeStart.mockClear();
  env.awakeStop.mockClear();
  env.v6.length = 0;
  env.routePrint.mockReset().mockResolvedValue('');
  env.mapper.open.mockReset().mockImplementation(() => new Promise(() => {}));
  env.mapper.renew.mockReset();
  env.mapper.close.mockReset().mockResolvedValue(undefined);
  env.mapper.probe.mockReset().mockResolvedValue('unmapped');
  env.window = null;
  env.snapshots.clear();
  env.save.mockReset().mockImplementation((partial: object) => Object.assign(env.settings, partial));
  host();
});

afterEach(async () => {
  host();
  await reconcileHosting();
  vi.useRealTimers();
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
    expect(env.started[0]!.seed).toHaveBeenCalledWith([expect.objectContaining({ id: 'a', ownerId: 'owner-a' })]);
    expect(hosted.serves('a')).toBe(true);
    expect(hosted.serves('b')).toBe(false);
  });

  it("seeds the hosted Space's ledger, and with it its bans and switches, before the bind completes", async () => {
    host('a');
    const ledger = { gen: 0, rev: 1, hosts: [], bans: [{ userId: 'bad', nameBox: 'NB' }], switches: { locked: true }, sig: 's' };
    (env.settings.spaces[0] as { ledger?: typeof ledger }).ledger = ledger;
    env.busy.set(28_080, 'EADDRINUSE');
    await reconcileHosting();
    expect(ports()).toEqual([28_080, 28_081]);
    for (const started of env.started) expect(started.seed).toHaveBeenCalledWith([expect.objectContaining({ id: 'a', ledger })]);
  });

  it("serves and seeds a backed-up Space only once its ledger grants this PC, and drops it when the grant ends", async () => {
    const grant = { userId: env.settings.userId, fp: env.settings.hostTls.fp };
    const backup = (hosts: (typeof grant)[]) => [{ id: 'b', ownerId: 'owner-b', backupHost: true, ledger: { gen: 0, rev: 1, hosts, bans: [], switches: {}, sig: 's' } } as never];
    env.settings.spaces = backup([]);
    expect((await reconcileHosting()).running).toBe(true);
    const started = env.started[0]!;
    expect(started.config.hosted.serves('b')).toBe(false);

    env.settings.spaces = backup([grant]);
    await reconcileHosting();
    expect(started.config.hosted.serves('b')).toBe(true);
    expect(started.seed.mock.calls.at(-1)![0]).toEqual([expect.objectContaining({ id: 'b' })]);

    env.settings.spaces = backup([]);
    await reconcileHosting();
    expect(started.drop).toHaveBeenCalledWith('b');
  });

  it('never stands by for a Space this PC hosts, nor for a backup with no host above it', async () => {
    host('a');
    await reconcileHosting();
    expect(await env.started[0]!.config.hosted.standby!('a')).toBe(false);
    env.settings.spaces.push({ id: 'b', backupHost: true } as never);
    expect(await env.started[0]!.config.hosted.standby!('b')).toBe(false);
  });

  it('forgets the unsigned state of a Space promoted to primary, before it re-seeds, and only on that edge', async () => {
    const mine = { userId: env.settings.userId, fp: env.settings.hostTls.fp };
    const box = { userId: 'b'.repeat(43), fp: 'B'.repeat(43) };
    const ranked = (...hosts: (typeof mine)[]) => [{ id: 'p', ownerId: 'owner-p', backupHost: true, ledger: { gen: 0, rev: 1, hosts, bans: [], switches: {}, sig: 's' } } as never];
    env.settings.spaces = ranked(box, mine);
    await reconcileHosting();
    const started = env.started[0]!;
    expect(started.forget).not.toHaveBeenCalled();

    env.settings.spaces = ranked(mine, box);
    await reconcileHosting();
    expect(started.forget).toHaveBeenCalledOnce();
    expect(started.forget).toHaveBeenCalledWith('p');
    expect(started.forget.mock.invocationCallOrder[0]!).toBeLessThan(started.seed.mock.invocationCallOrder.at(-1)!);

    await reconcileHosting();
    expect(started.forget).toHaveBeenCalledOnce();
  });

  it('seeds a Space marked hosted while the server runs, without a restart', async () => {
    host('a');
    await reconcileHosting();
    host('a', 'b');
    await reconcileHosting();
    expect(env.started).toHaveLength(1);
    expect(env.started[0]!.seed.mock.calls.at(-1)![0]).toEqual([
      expect.objectContaining({ id: 'a', ownerId: 'owner-a' }),
      expect.objectContaining({ id: 'b', ownerId: 'owner-b' }),
    ]);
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

describe('keeping the saved records in step with the server', () => {
  const ledgerOf = (rev: number, hosts: { userId: string; fp: string }[] = []) => ({ gen: 0, rev, hosts, bans: [], switches: {}, sig: 's' });
  const snapOf = (id: string, over: object = {}) => ({ id, ownerId: `owner-${id}`, fallbackUrls: [], rooms: [], ...over });
  const settled = async (done: () => boolean): Promise<void> => {
    for (let i = 0; i < 50 && !done(); i++) await new Promise((resolve) => setImmediate(resolve));
  };

  it('saves the patched record once and reconciles, when a change arrives with no window', async () => {
    host('a');
    await reconcileHosting();
    const started = env.started[0]!;
    const seeded = started.seed.mock.calls.length;
    env.snapshots.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    started.config.hosted.changed!('a');
    started.config.hosted.changed!('a');
    await settled(() => env.save.mock.calls.length > 0);
    expect(env.save).toHaveBeenCalledOnce();
    expect(env.save.mock.calls[0]![0].spaces[0]).toMatchObject({ id: 'a', ledger: ledgerOf(2) });
    await settled(() => started.seed.mock.calls.length > seeded);
    expect(started.seed).toHaveBeenCalledTimes(seeded + 1);
  });

  it("hands a window's renderer the changed Spaces' snapshots, and saves nothing itself", async () => {
    host('a', 'b');
    await reconcileHosting();
    env.window = {};
    env.push.mockClear();
    env.snapshots.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    env.snapshots.set('b', snapOf('b', { ledger: ledgerOf(3) }));
    env.started[0]!.config.hosted.changed!('a');
    env.started[0]!.config.hosted.changed!('a');
    await settled(() => env.push.mock.calls.length > 0);
    await settled(() => false);
    expect(env.push).toHaveBeenCalledOnce();
    expect(env.push).toHaveBeenCalledWith('chickadee:served-snapshots-changed', [{ spaceId: 'a', snap: snapOf('a', { ledger: ledgerOf(2) }) }]);
    expect(env.save).not.toHaveBeenCalled();
  });

  it('servedSnapshots answers for every served Space the server holds', async () => {
    host('a', 'b', 'c');
    await reconcileHosting();
    env.snapshots.set('a', snapOf('a'));
    env.snapshots.set('c', snapOf('c'));
    expect(servedSnapshots()).toEqual([{ spaceId: 'a', snap: snapOf('a') }, { spaceId: 'c', snap: snapOf('c') }]);
  });

  it('saves nothing for a snapshot the record already holds', async () => {
    host('a');
    await reconcileHosting();
    env.snapshots.set('a', snapOf('a'));
    env.started[0]!.config.hosted.changed!('a');
    await settled(() => false);
    expect(env.save).not.toHaveBeenCalled();
  });

  it('drops a Space whose grant a ledger from the server revoked', async () => {
    const mine = { userId: env.settings.userId, fp: env.settings.hostTls.fp };
    env.settings.spaces = [{ id: 'b', ownerId: 'owner-b', backupHost: true, ledger: ledgerOf(1, [mine]) } as never];
    await reconcileHosting();
    const started = env.started[0]!;
    expect(started.config.hosted.serves('b')).toBe(true);
    env.snapshots.set('b', snapOf('b', { ledger: ledgerOf(2) }));
    started.config.hosted.changed!('b');
    await settled(() => started.drop.mock.calls.length > 0);
    expect(started.drop).toHaveBeenCalledWith('b');
    expect(started.config.hosted.serves('b')).toBe(false);
  });

  it('syncServedRecords flushes every served Space at once', async () => {
    host('a', 'b');
    await reconcileHosting();
    env.snapshots.set('a', snapOf('a', { ledger: ledgerOf(2) }));
    env.snapshots.set('b', snapOf('b', { ledger: ledgerOf(3) }));
    syncServedRecords();
    expect(env.save).toHaveBeenCalledOnce();
    expect(env.save.mock.calls[0]![0].spaces).toMatchObject([{ ledger: ledgerOf(2) }, { ledger: ledgerOf(3) }]);
  });
});

describe("a hosted Space's backup list", () => {
  it("is this PC's addresses, written into its own server, while the ledger lists no hosts", async () => {
    host('a', 'b');
    (env.settings.spaces[1] as { ledger?: object }).ledger = { gen: 0, rev: 1, hosts: [{ url: 'wss://fixed' }], bans: [], switches: {}, sig: 's' };
    await reconcileHosting();
    const { setFallbacks } = env.started[0]!;
    expect(setFallbacks).toHaveBeenCalledWith('a', [fp('ws://192.168.2.5:28080')]);
    expect(setFallbacks).not.toHaveBeenCalledWith('b', expect.anything());
  });
});

describe('the standby probe', () => {
  const tls = mintHostTls();
  let server: Server;
  let wss: WebSocketServer;
  let port = 0;
  /** How many `check-space` the host above has been asked. */
  let asked = 0;

  beforeEach(async () => {
    asked = 0;
    server = createServer({ cert: tls.cert, key: tls.key });
    wss = new WebSocketServer({ server });
    wss.on('connection', (socket) =>
      socket.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; spaceId: string };
        if (msg.type !== 'check-space') return;
        asked += 1;
        socket.send(JSON.stringify({ type: 'space-status', spaceId: msg.spaceId, exists: true }));
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  /** The standby gate for a backed-up Space whose primary is the test server, at an address naming certificate `cert`. */
  async function gateFor(id: string, cert: string): Promise<(spaceId: string) => Promise<boolean>> {
    env.settings.spaces = [{ id, ownerId: 'owner', backupHost: true, customSignalingUrl: `wss://127.0.0.1:${port}/?fp=${cert}` } as never];
    await reconcileHosting();
    return env.started.at(-1)!.config.hosted.standby!;
  }

  const ledgerOf = (...hosts: { userId: string; fp: string }[]) => ({ gen: 0, rev: 1, hosts, bans: [], switches: {}, sig: 's' });
  const box = () => ({ userId: 'b'.repeat(43), fp: tls.fp });
  const mine = () => ({ userId: env.settings.userId, fp: env.settings.hostTls.fp });

  it('stands by, and reports a backup, for a hosted Space the ledger ranks second', async () => {
    env.settings.spaces = [{ id: 'h', ownerId: 'owner', hosted: true, fallbackSignalingUrls: [`wss://127.0.0.1:${port}/?fp=${tls.fp}`], ledger: ledgerOf(box(), mine()) } as never];
    await reconcileHosting();
    const { hosted } = env.started.at(-1)!.config as unknown as { hosted: { standby: (id: string) => Promise<boolean>; backup: (id: string) => boolean } };
    expect(hosted.backup('h')).toBe(true);
    expect(await hosted.standby('h')).toBe(true);
    expect(asked).toBe(1);
  });

  it('neither stands by nor reports a backup for a granted backup the ledger ranks first', async () => {
    env.settings.spaces = [{ id: 'g', ownerId: 'owner', backupHost: true, fallbackSignalingUrls: [`wss://127.0.0.1:${port}/?fp=${tls.fp}`], ledger: ledgerOf(mine(), box()) } as never];
    await reconcileHosting();
    const { hosted } = env.started.at(-1)!.config as unknown as { hosted: { standby: (id: string) => Promise<boolean>; backup: (id: string) => boolean } };
    expect(hosted.backup('g')).toBe(false);
    expect(await hosted.standby('g')).toBe(false);
    expect(asked).toBe(0);
  });

  it('stands by while the host above, under the certificate its address names, says the Space holds there', async () => {
    const standby = await gateFor('b1', tls.fp);
    expect(await standby('b1')).toBe(true);
    expect(asked).toBe(1);
  });

  it('asks nothing of a server whose certificate is not the one its address names', async () => {
    const standby = await gateFor('b2', 'Z'.repeat(43));
    expect(await standby('b2')).toBe(false);
    expect(asked).toBe(0);
  });

  it('answers a second ask inside the cache window without asking again', async () => {
    const standby = await gateFor('b3', tls.fp);
    expect(await standby('b3')).toBe(true);
    expect(await standby('b3')).toBe(true);
    expect(asked).toBe(1);
  });
});

describe('publishing the granted addresses', () => {
  const tls = mintHostTls();
  const peers = [mintHostTls(), mintHostTls()];
  const me = mintIdentity();
  const saved = { ...env.settings };
  interface Fake { port: number; got: { spaceId: string; urls: string[]; sig: string }[]; accept: boolean; stop: () => Promise<void> }
  let fakes: Fake[] = [];

  /** A real wss server under `cert` that answers every host-addresses with an ack. */
  async function fake(cert: { cert: string; key: string }): Promise<Fake> {
    const server = createServer(cert);
    const wss = new WebSocketServer({ server });
    const out: Fake = { port: 0, got: [], accept: true, stop: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => wss.close(resolve));
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    } };
    wss.on('connection', (socket) =>
      socket.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; spaceId: string; urls: string[]; sig: string };
        if (msg.type !== 'host-addresses') return;
        out.got.push(msg);
        socket.send(JSON.stringify({ type: 'host-addresses-ack', spaceId: msg.spaceId, accepted: out.accept }));
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    out.port = (server.address() as AddressInfo).port;
    fakes.push(out);
    return out;
  }
  const at = (f: Fake, certFp: string) => `wss://127.0.0.1:${f.port}/?fp=${certFp}`;
  const until = async (done: () => boolean): Promise<void> => {
    for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setImmediate(resolve));
    expect(done()).toBe(true);
  };
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  const ledger = (fps: string[]) => ({ gen: 0, rev: 1, hosts: fps.map((f) => ({ userId: me.userId, fp: f })), bans: [], switches: {}, sig: 's' });

  beforeEach(() => {
    Object.assign(env.settings, { userId: me.userId, identitySeed: me.identitySeed, hostTls: tls });
  });

  afterEach(async () => {
    Object.assign(env.settings, saved);
    await Promise.all(fakes.map((f) => f.stop()));
    fakes = [];
  });

  it('sends a hosted granted Space to this PC own server, signed, once', async () => {
    const own = await fake(tls);
    env.settings.hostPort = own.port;
    env.settings.spaces = [{ id: 'h', ownerId: me.userId, hosted: true, ledger: ledger([tls.fp]) } as never];
    await reconcileHosting();
    await until(() => own.got.length === 1);
    expect(own.got[0]).toMatchObject({ spaceId: 'h', urls: [`wss://192.168.2.5:${own.port}/?fp=${tls.fp}`] });
    expect(own.got[0]!.sig).toHaveLength(86);
    await reconcileHosting();
    await settle();
    expect(own.got).toHaveLength(1);
  });

  it('sends a backed-up Space down its walk minus its own address, the first server that accepts winning', async () => {
    const refuses = await fake(peers[0]!);
    refuses.accept = false;
    const own = await fake(tls);
    const accepts = await fake(peers[1]!);
    const later = await fake(peers[1]!);
    env.settings.spaces = [
      {
        id: 'b',
        ownerId: 'owner',
        backupHost: true,
        customSignalingUrl: at(refuses, peers[0]!.fp),
        fallbackSignalingUrls: [at(own, tls.fp), at(accepts, peers[1]!.fp), at(later, peers[1]!.fp)],
        // Another host ranks first, so this PC is a backup and walks.
        ledger: ledger([peers[0]!.fp, tls.fp]),
      } as never,
    ];
    await reconcileHosting();
    await until(() => accepts.got.length === 1);
    expect(refuses.got).toHaveLength(1);
    expect(own.got).toHaveLength(0);
    expect(later.got).toHaveLength(0);
  });

  it('sends nothing for a Space whose ledger does not grant this PC', async () => {
    const own = await fake(tls);
    env.settings.hostPort = own.port;
    env.settings.spaces = [{ id: 'n', ownerId: me.userId, hosted: true, ledger: ledger([peers[0]!.fp]) } as never];
    await reconcileHosting();
    await settle();
    expect(own.got).toHaveLength(0);
  });

  it('sends a changed address list again', async () => {
    const own = await fake(tls);
    env.settings.hostPort = own.port;
    env.settings.spaces = [{ id: 'h', ownerId: me.userId, hosted: true, ledger: ledger([tls.fp]) } as never];
    await reconcileHosting();
    await until(() => own.got.length === 1);
    env.settings.hostAddress = 'home.example.com';
    await reconcileHosting();
    await until(() => own.got.length === 2);
    expect(own.got[1]!.urls).not.toEqual(own.got[0]!.urls);
    env.settings.hostAddress = '';
  });

  it('retries a refused publish after 60 s, once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const own = await fake(tls);
    own.accept = false;
    env.settings.hostPort = own.port;
    env.settings.spaces = [{ id: 'h', ownerId: me.userId, hosted: true, ledger: ledger([tls.fp]) } as never];
    await reconcileHosting();
    await until(() => own.got.length === 1);
    await settle();
    own.accept = true;
    await vi.advanceTimersByTimeAsync(60_000);
    await until(() => own.got.length === 2);
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(own.got).toHaveLength(2);
  });
});

describe('resumeHosting', () => {
  const tls = mintHostTls();
  const me = mintIdentity();
  const saved = { ...env.settings };
  afterEach(() => Object.assign(env.settings, saved));

  it('publishes every grant again and reconciles, though nothing changed', async () => {
    const server = createServer(tls);
    const wss = new WebSocketServer({ server });
    const got: string[] = [];
    wss.on('connection', (socket) =>
      socket.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; spaceId: string };
        if (msg.type !== 'host-addresses') return;
        got.push(msg.spaceId);
        socket.send(JSON.stringify({ type: 'host-addresses-ack', spaceId: msg.spaceId, accepted: true }));
      }),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    Object.assign(env.settings, { userId: me.userId, identitySeed: me.identitySeed, hostTls: tls, hostPort: (server.address() as AddressInfo).port });
    env.settings.spaces = [{ id: 'h', ownerId: me.userId, hosted: true, ledger: { gen: 0, rev: 1, hosts: [{ userId: me.userId, fp: tls.fp }], bans: [], switches: {}, sig: 's' } } as never];
    await reconcileHosting();
    const until = async (done: () => boolean): Promise<void> => {
      for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setImmediate(resolve));
      expect(done()).toBe(true);
    };
    await until(() => got.length === 1);

    resumeHosting();
    await until(() => got.length === 2);

    for (const client of wss.clients) client.terminate();
    await new Promise((resolve) => wss.close(resolve));
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('renews the port mapping now, and does nothing to a mapping that is not there', async () => {
    env.mapper.open.mockResolvedValue(PUBLIC);
    env.mapper.renew.mockResolvedValue({ mapped: true, externalPort: 28_080, address: '203.0.113.9' });
    resumeHosting();
    expect(env.mapper.renew).not.toHaveBeenCalled();

    host('a');
    await reconcileHosting();
    await flush();
    resumeHosting();
    await flush();
    expect(env.mapper.renew).toHaveBeenCalledTimes(1);
    expect(lastPushed().urls[0]).toBe(fp('ws://203.0.113.9:28080'));
  });
});

describe('the tray status line', () => {
  it('follows what is being hosted', async () => {
    host('a', 'b');
    await reconcileHosting();
    expect(env.trayStatus).toHaveBeenLastCalledWith('Hosting 2 Spaces');
    host();
    await reconcileHosting();
    expect(env.trayStatus).toHaveBeenLastCalledWith('Nothing to host');
  });
});

describe('keeping the PC awake', () => {
  it('holds a blocker once while Host only is on and a Space is hosted', async () => {
    env.settings.hostOnly = true;
    host('a');
    await reconcileHosting();
    await reconcileHosting();
    expect(env.awakeStart).toHaveBeenCalledTimes(1);
    expect(env.awakeStart).toHaveBeenCalledWith('prevent-app-suspension');
  });

  it('releases the blocker when Host only turns off', async () => {
    env.settings.hostOnly = true;
    host('a');
    await reconcileHosting();
    env.settings.hostOnly = false;
    await reconcileHosting();
    expect(env.awakeStop).toHaveBeenCalledWith(7);
  });

  it('releases the blocker when the server stops', async () => {
    env.settings.hostOnly = true;
    host('a');
    await reconcileHosting();
    host();
    await reconcileHosting();
    expect(env.awakeStop).toHaveBeenCalledWith(7);
  });

  it('holds nothing while nothing is hosted', async () => {
    env.settings.hostOnly = true;
    await reconcileHosting();
    expect(env.awakeStart).not.toHaveBeenCalled();
  });
});

describe('touchesHosting', () => {
  it('counts hostOnly', () => {
    expect(touchesHosting({ hostOnly: true })).toBe(true);
    expect(touchesHosting({ volume: 1 } as never)).toBe(false);
  });
});

describe('addresses', () => {
  const route = (address: string) => `  0.0.0.0          0.0.0.0    192.168.2.254    ${address}     25`;

  it('carries only the first-ranked LAN address until the route names the interface', async () => {
    host('a');
    const status = await reconcileHosting();
    expect(status.urls).toEqual([fp('ws://192.168.2.5:28080')]);
  });

  it("carries the default route's interface address, not every adapter's", async () => {
    env.routePrint.mockResolvedValue(route('172.25.0.1'));
    host('a');
    await reconcileHosting();
    await flush();
    expect(lastPushed().urls).toEqual([fp('ws://172.25.0.1:28080')]);
  });

  it('leads urls with hostAddress and the granted external port when a walk changed it', async () => {
    env.settings.hostAddress = 'home.example.com';
    env.mapper.open.mockResolvedValue({ mapped: true, externalPort: 28_083, address: '203.0.113.7' });
    host('a');
    await reconcileHosting();
    await flush();
    expect(lastPushed().urls).toEqual([fp('ws://home.example.com:28083'), fp('ws://192.168.2.5:28080')]);
  });

  it('leads with hostAddress and the bound port when nothing is mapped', async () => {
    env.settings.hostAddress = 'home.example.com';
    host('a');
    const status = await reconcileHosting();
    expect(status.urls[0]).toBe(fp('ws://home.example.com:28080'));
  });
});

describe('port mapping', () => {
  it('answers checking before the router replies, then pushes internet with the public URL first', async () => {
    const settle = pendingOpen();
    host('a');
    const status = await reconcileHosting();
    expect(status.reach).toBe('checking');
    expect(env.mapper.open).toHaveBeenCalledWith(28_080, null);
    settle(PUBLIC);
    await flush();
    expect(lastPushed()).toMatchObject({ reach: 'internet' });
    expect(lastPushed().urls[0]).toBe(fp('ws://203.0.113.7:28080'));
  });

  it('never opens with the setting off, and reports off', async () => {
    env.settings.hostPortMapping = false;
    host('a');
    const status = await reconcileHosting();
    expect(status).toMatchObject({ running: true, reach: 'off' });
    expect(env.mapper.open).not.toHaveBeenCalled();
  });

  it('closes when the setting is turned off, and opens again when it is turned on', async () => {
    env.mapper.open.mockResolvedValue(PUBLIC);
    host('a');
    await reconcileHosting();
    await flush();
    env.settings.hostPortMapping = false;
    const status = await reconcileHosting();
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
    expect(status.reach).toBe('off');
    expect(status.urls).not.toContain(fp('ws://203.0.113.7:28080'));
    env.settings.hostPortMapping = true;
    await reconcileHosting();
    expect(env.mapper.open).toHaveBeenCalledTimes(2);
  });

  it('closes when the last hosted Space is unmarked', async () => {
    env.mapper.open.mockResolvedValue(PUBLIC);
    host('a');
    await reconcileHosting();
    await flush();
    host();
    await reconcileHosting();
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
  });

  it('closes the mapper on a stop while an open is in flight, and drops its late result', async () => {
    const settle = pendingOpen();
    host('a');
    await reconcileHosting();
    host();
    await reconcileHosting();
    // The mapper deletes what an open overtaken by close() added (portMapping.test).
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
    env.push.mockClear();
    settle(PUBLIC);
    await flush();
    expect(env.push).not.toHaveBeenCalled();
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
  });

  it('renews on an interval and pushes the changed address', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    env.mapper.open.mockResolvedValue(PUBLIC);
    env.mapper.renew.mockResolvedValue({ mapped: true, externalPort: 28_080, address: '203.0.113.9' });
    host('a');
    await reconcileHosting();
    await flush();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(env.mapper.renew).toHaveBeenCalledTimes(1);
    expect(lastPushed().urls[0]).toBe(fp('ws://203.0.113.9:28080'));
  });

  it('asks the router again on the interval while nothing is mapped', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    env.mapper.open.mockResolvedValueOnce({ mapped: false }).mockResolvedValueOnce(PUBLIC);
    host('a');
    await reconcileHosting();
    await flush();
    expect(lastPushed().reach).toBe('unmapped');
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(env.mapper.open).toHaveBeenCalledTimes(2);
    expect(env.mapper.renew).not.toHaveBeenCalled();
    expect(lastPushed().reach).toBe('internet');
  });

  it('closes the mapper when mapping is turned off during a re-open on the interval, and drops its late result', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    env.mapper.open.mockResolvedValueOnce({ mapped: false });
    host('a');
    await reconcileHosting();
    await flush();
    const settle = pendingOpen();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    env.settings.hostPortMapping = false;
    await reconcileHosting();
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
    env.push.mockClear();
    settle(PUBLIC);
    await flush();
    expect(env.push).not.toHaveBeenCalled();
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
  });

  it('opens from scratch after a renewal that lost the mapping', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    env.mapper.open.mockResolvedValue(PUBLIC);
    env.mapper.renew.mockResolvedValue({ mapped: false });
    host('a');
    await reconcileHosting();
    await flush();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(lastPushed().reach).toBe('unmapped');
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(env.mapper.open).toHaveBeenCalledTimes(2);
    expect(lastPushed().reach).toBe('internet');
  });
});

describe('IPv6', () => {
  const route = '  0.0.0.0          0.0.0.0    192.168.2.254    192.168.2.5     25';
  const global = { address: '2001:db8::5', family: 'IPv6', internal: false, cidr: '2001:db8::5/64' };
  const linkLocal = { address: 'fe80::1', family: 'IPv6', internal: false, cidr: 'fe80::1/64', scopeid: 10 };
  const url = fp('ws://[2001:db8::5]:28080');

  it('asks for a pinhole, and keeps the address out of the codes while none is open', async () => {
    env.v6.push(linkLocal, global);
    env.routePrint.mockResolvedValue(route);
    env.mapper.open.mockResolvedValue({ mapped: true, externalPort: 28_083, address: '203.0.113.7' });
    host('a');
    await reconcileHosting();
    await flush();
    expect(env.mapper.open).toHaveBeenCalledWith(28_080, { address: '2001:db8::5', scopeId: 10 });
    expect(lastPushed()).toMatchObject({ ipv6: null, urls: [fp('ws://203.0.113.7:28083'), fp('ws://192.168.2.5:28080')] });
  });

  it('rides the codes with the bound port once the router opened a pinhole for it', async () => {
    env.v6.push(linkLocal, global);
    env.routePrint.mockResolvedValue(route);
    env.mapper.open.mockResolvedValue({ mapped: true, externalPort: 28_083, address: '203.0.113.7', pinhole: '2001:db8::5' });
    host('a');
    await reconcileHosting();
    await flush();
    expect(lastPushed()).toMatchObject({ ipv6: 'open', urls: [fp('ws://203.0.113.7:28083'), url, fp('ws://192.168.2.5:28080')] });
  });

  it('is open when only the pinhole was granted', async () => {
    env.v6.push(linkLocal, global);
    env.mapper.open.mockResolvedValue({ mapped: false, pinhole: '2001:db8::5' });
    host('a');
    await reconcileHosting();
    await flush();
    expect(lastPushed()).toMatchObject({ ipv6: 'open', reach: 'unmapped' });
  });

  it('is null, and out of the codes, with mapping off or no global address', async () => {
    env.v6.push(linkLocal, global);
    env.settings.hostPortMapping = false;
    host('a');
    expect(await reconcileHosting()).toMatchObject({ ipv6: null, urls: [fp('ws://192.168.2.5:28080')] });
    env.settings.hostPortMapping = true;
    env.v6.length = 0;
    expect((await reconcileHosting()).ipv6).toBeNull();
  });

  it('passes the current address to each renewal', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    env.v6.push(linkLocal, global);
    env.mapper.open.mockResolvedValue(PUBLIC);
    env.mapper.renew.mockResolvedValue(PUBLIC);
    host('a');
    await reconcileHosting();
    await flush();
    env.v6.length = 0;
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(env.mapper.renew).toHaveBeenCalledWith(null);
  });
});

describe('releaseBeforeQuit', () => {
  const event = () => ({ preventDefault: vi.fn() });

  it('does nothing without a mapping', async () => {
    host('a');
    await reconcileHosting();
    const e = event();
    const quit = vi.fn();
    releaseBeforeQuit(e, quit);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });

  async function mapped(): Promise<void> {
    env.mapper.open.mockResolvedValue(PUBLIC);
    host('a');
    await reconcileHosting();
    await flush();
  }

  it('holds the quit for a pinhole held without an IPv4 mapping', async () => {
    env.mapper.open.mockResolvedValue({ mapped: false, pinhole: '2001:db8::5' });
    host('a');
    await reconcileHosting();
    await flush();
    const e = event();
    const quit = vi.fn();
    releaseBeforeQuit(e, quit);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
    await flush();
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('holds the quit until the close settles, and holds only once', async () => {
    await mapped();
    const e = event();
    const quit = vi.fn();
    releaseBeforeQuit(e, quit);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(env.mapper.close).toHaveBeenCalledTimes(1);
    await flush();
    expect(quit).toHaveBeenCalledTimes(1);
    const again = event();
    releaseBeforeQuit(again, quit);
    expect(again.preventDefault).not.toHaveBeenCalled();
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('quits after 1000 ms when the close never settles', async () => {
    await mapped();
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    env.mapper.close.mockImplementation(() => new Promise(() => {}));
    const quit = vi.fn();
    releaseBeforeQuit(event(), quit);
    await vi.advanceTimersByTimeAsync(999);
    expect(quit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(quit).toHaveBeenCalledTimes(1);
    env.mapper.close.mockResolvedValue(undefined);
  });
});

describe('probeReach', () => {
  it('is off with mapping off, asking nothing', async () => {
    env.settings.hostPortMapping = false;
    expect(await probeReach()).toBe('off');
    expect(env.mapper.probe).not.toHaveBeenCalled();
  });

  it('answers from a known live mapping without probing', async () => {
    host('a');
    const settle = pendingOpen();
    await reconcileHosting();
    settle(PUBLIC);
    await flush();
    expect(await probeReach()).toBe('internet');
    expect(env.mapper.probe).not.toHaveBeenCalled();
  });

  it('otherwise asks the mapper', async () => {
    env.mapper.probe.mockResolvedValue('lan');
    expect(await probeReach()).toBe('lan');
    expect(env.mapper.probe).toHaveBeenCalledTimes(1);
  });

  it('leaves the queue free while the probe is pending', async () => {
    env.mapper.probe.mockImplementation(() => new Promise(() => {}));
    void probeReach();
    host('a');
    expect((await reconcileHosting()).running).toBe(true);
  });
});

describe('a join from outside the network', () => {
  it('confirms reach once, ignores LAN joins, and starts over with the next run', async () => {
    host('a');
    await reconcileHosting();
    const { joined } = env.started[0]!.config.hosted;
    env.push.mockClear();
    joined!('::ffff:192.168.2.9');
    expect(env.push).not.toHaveBeenCalled();
    joined!('198.51.100.4');
    expect(lastPushed()).toMatchObject({ reach: 'internet', outsideJoin: true });

    host();
    await reconcileHosting();
    host('a');
    const status = await reconcileHosting();
    expect(status).toMatchObject({ outsideJoin: false });
    expect(status.reach).not.toBe('internet');
  });
});
