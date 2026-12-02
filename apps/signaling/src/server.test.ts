import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  MAX_ID_LEN,
  MAX_ROOMS,
  SEALED_AVATAR_MAX_LEN,
  SEALED_BANNER_MAX_LEN,
  SEALED_ROOM_MAX_LEN,
  SEALED_SOUNDBOARD_MAX_LEN,
  SEALED_STATUS_MAX_LEN,
  SEALED_TEXT_MAX_LEN,
  wireCap,
  SERVER_CLOSE_CODES,
  joinProofMessage,
  ledgerStatement,
  type ServerMessage,
  type SpaceLedger,
  type SpaceSeed,
} from '@chickadee/shared';
import { CONNECTION_RATE_LIMIT, JOIN_DEADLINE_MS, MAX_CONNECTIONS_PER_IP, MAX_WS_PAYLOAD } from './config';
import { startSignalingServer, type RunningSignalingServer } from './server';
import { ROSTER_EXPIRY_MS, rooms as liveRooms } from './state';

// A pinned floor, so a raise of the real one leaves these joins admitted and a join without a version outdated.
vi.mock('@chickadee/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@chickadee/shared')>()),
  MIN_PROTOCOL_VERSION: 1,
}));

const remote = vi.hoisted(() => ({ on: false }));

// Every test socket dials 127.0.0.1; the flag makes the server see another machine.
vi.mock('./logic', async (importOriginal) => {
  const real = await importOriginal<typeof import('./logic')>();
  return { ...real, isLoopbackAddress: (address: string | undefined) => !remote.on && real.isLoopbackAddress(address) };
});

vi.mock('./handlers/dispatch', () => ({
  dispatchClientMessage: () => {
    throw new Error('handler threw');
  },
}));

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 2000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Pings and waits for the pong, which arrives after everything the server sent this socket before reading the ping. */
async function roundTrip({ ws, inbox }: { ws: WebSocket; inbox: ServerMessage[] }): Promise<void> {
  const pongs = (): number => inbox.filter((m) => m.type === 'pong').length;
  const before = pongs();
  ws.send(JSON.stringify({ type: 'ping' }));
  await until(() => pongs() > before);
}

let server: RunningSignalingServer | null = null;

const seedOf = (over: Partial<SpaceSeed> & { id: string }): SpaceSeed => ({ rooms: [], ownerId: null, fallbackUrls: [], ...over });

const identities = new Map<string, { userId: string; privateKey: KeyObject }>();

/** user-ada's signed ledger for the Space 'mine', as a host seed carries it from her record. */
function adaLedger(over: { rev?: number; hosts?: SpaceLedger['hosts']; bans?: { userId: string; nameBox: string }[]; switches?: Record<string, boolean> } = {}): SpaceLedger {
  const body = { gen: 0, rev: over.rev ?? 1, hosts: over.hosts ?? [], bans: over.bans ?? [], switches: over.switches ?? {} };
  return { ...body, sig: sign(null, Buffer.from(ledgerStatement('mine', body)), identityOf('user-ada').privateKey).toString('base64url') };
}

/** One Ed25519 pair per label, so a label is the same user across joins; its userId is the public key. */
function identityOf(label: string): { userId: string; privateKey: KeyObject } {
  let identity = identities.get(label);
  if (!identity) {
    const { privateKey } = generateKeyPairSync('ed25519');
    identity = { userId: privateKey.export({ format: 'jwk' }).x!, privateKey };
    identities.set(label, identity);
  }
  return identity;
}

const userIdOf = (label: string): string => identityOf(label).userId;

interface Client {
  ws: WebSocket;
  /** Everything the server sent, the challenge aside. */
  inbox: ServerMessage[];
  host: string;
  nonce: string;
  /** The SHA-256 (base64url) of the certificate a wss server presented. */
  fingerprint?: string;
}

/** Opens a socket and waits for the challenge the server sends first. */
async function dial(port: number, onClose?: (code: number, reason: string) => void, scheme: 'ws' | 'wss' = 'ws'): Promise<Client> {
  const host = `127.0.0.1:${port}`;
  // The app trusts a hosted certificate by its fingerprint, which the test reads off the handshake instead.
  const ws = new WebSocket(`${scheme}://${host}`, { rejectUnauthorized: false });
  const client: Client = { ws, inbox: [], host, nonce: '' };
  ws.once('upgrade', (res) => {
    const socket = res.socket as TLSSocket;
    if (socket.encrypted) client.fingerprint = createHash('sha256').update(socket.getPeerCertificate().raw).digest('base64url');
  });
  // Not `until`: the deadline tests dial under fake timers.
  const challenged = new Promise<void>((resolve) =>
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerMessage;
      if (msg.type === 'challenge') {
        client.nonce = msg.nonce;
        resolve();
      } else client.inbox.push(msg);
    }),
  );
  if (onClose) ws.on('close', (code, reason) => onClose(code, String(reason)));
  await once(ws, 'open');
  await challenged;
  return client;
}

/** What a join signs: the socket's own nonce and host unless a test says otherwise. */
function proofFor(client: Client, label: string, spaceId: string, over: { nonce?: string; host?: string } = {}): string {
  const message = joinProofMessage(over.nonce ?? client.nonce, over.host ?? client.host, spaceId);
  return sign(null, Buffer.from(message), identityOf(label).privateKey).toString('base64url');
}

/** A signed join by `label`; `fields` override or extend it. */
function joinFor(client: Client, label: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  const spaceId = typeof fields.spaceId === 'string' ? fields.spaceId : 'space-1';
  return { type: 'join', spaceId, room: null, displayName: label, userId: userIdOf(label), rooms: [], protocol: 1, proof: proofFor(client, label, spaceId), ...fields };
}

/** A client's join to the Space, and everything the server sent it until it was welcomed or closed. */
async function joinAs(label: string, room: string | null = null, port: number = server!.port, fields: Record<string, unknown> = {}): Promise<{ ws: WebSocket; inbox: ServerMessage[] }> {
  const client = await dial(port);
  client.ws.send(JSON.stringify(joinFor(client, label, { room, rooms: [{ id: 'general', box: 'QUJD'.repeat(12) }], ...fields })));
  await until(() => client.inbox.some((m) => m.type === 'welcome') || client.ws.readyState === WebSocket.CLOSED);
  return { ws: client.ws, inbox: client.inbox };
}

/** A join the server may refuse: how its socket closed (null if it was welcomed instead), and what it was sent first. */
async function refusable(fields: Record<string, unknown>): Promise<{ close: { code: number; reason: string } | null; inbox: ServerMessage[] }> {
  let close: { code: number; reason: string } | null = null;
  const client = await dial(server!.port, (code, reason) => (close = { code, reason }));
  client.ws.send(JSON.stringify(joinFor(client, 'user-ada', { rooms: [], ...fields })));
  await until(() => close !== null || client.inbox.some((m) => m.type === 'welcome'));
  client.ws.close();
  return { close, inbox: client.inbox };
}

afterEach(async () => {
  vi.useRealTimers();
  remote.on = false;
  await server?.close();
  server = null;
  vi.restoreAllMocks();
});

describe('the socket listener', () => {
  it('drops a message whose handler throws and keeps answering', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    const { ws, inbox } = await joinAs('user-ada');

    ws.send(JSON.stringify({ type: 'release-spotlight' }));
    ws.send(JSON.stringify({ type: 'ping' }));
    await until(() => inbox.some((m) => m.type === 'pong'));

    expect(errors).toHaveBeenCalledWith(expect.stringContaining('release-spotlight'), expect.any(Error));
    ws.close();
  });

  it('answers a check-space for a junk or over-long Space id with the id clamped, once per socket', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    const answers: ServerMessage[][] = [];
    for (const spaceId of [{ id: 'space-1' }, 'x'.repeat(500)]) {
      let code = 0;
      const { ws, inbox } = await dial(server.port, (c) => (code = c));
      ws.send(JSON.stringify({ type: 'check-space', spaceId }));
      ws.send(JSON.stringify({ type: 'check-space', spaceId: 'space-1' }));
      await until(() => code !== 0);
      expect(code).toBe(1000);
      answers.push(inbox);
    }

    expect(answers).toEqual([
      [{ type: 'space-status', spaceId: '', exists: false, reason: 'not-found' }],
      [{ type: 'space-status', spaceId: 'x'.repeat(MAX_ID_LEN), exists: false, reason: 'not-found' }],
    ]);
  });

  it('tells a check-space with the wrong join secret so, without saying whether the Space exists', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: 'pw', allowedOrigins: [] });
    await server.ready;

    const { ws, inbox } = await dial(server.port);
    ws.send(JSON.stringify({ type: 'check-space', spaceId: 'space-1', secret: 'nope' }));
    await until(() => inbox.length === 1);

    expect(inbox).toEqual([{ type: 'space-status', spaceId: 'space-1', exists: false, reason: 'wrong-secret' }]);
    ws.close();
  });
});

// Test-only: a certificate and key minted the way main/hostTlsLogic.ts mints them, for 127.0.0.1 alone.
const TEST_TLS = {
  cert: [
    '-----BEGIN CERTIFICATE-----',
    'MIIBHjCBxQIQZ8pfIZC0FTkcaV2yAA8RbDAKBggqhkjOPQQDAjAUMRIwEAYDVQQD',
    'DAljaGlja2FkZWUwHhcNMjYxMTE1MDAwMDAwWhcNNDkxMjMxMjM1OTU5WjAUMRIw',
    'EAYDVQQDDAljaGlja2FkZWUwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAS28qzC',
    'VPuiwbEMmI3hdu+pI6tKlI2g5arf98rkDGWO5cUqCduohADHhldsFn8qEJkisR9C',
    'Bg6KzE7fwVtE+mEEMAoGCCqGSM49BAMCA0gAMEUCIQCzVTWlCb9+sS3D21ot9gs4',
    'DgL1JDQTZKwlcDtWBdT/1wIgWoGV6EPG+9QFJQnLXqXQ2agKwNeYZiNVKZ4WH7H9',
    '51A=',
    '-----END CERTIFICATE-----',
  ].join('\n'),
  key: [
    '-----BEGIN PRIVATE KEY-----',
    'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgoIajpa6GhqmWmK5N',
    'xRmfDQVwdrDrmyUk0vADcSnDEWehRANCAAS28qzCVPuiwbEMmI3hdu+pI6tKlI2g',
    '5arf98rkDGWO5cUqCduohADHhldsFn8qEJkisR9CBg6KzE7fwVtE+mEE',
    '-----END PRIVATE KEY-----',
  ].join('\n'),
};
const TEST_FP = 'RIbZNwkwNZ6daPDnWj0uMm9u1jiCcWl_ceuLFibvFTw';

describe('a server given a certificate', () => {
  it('welcomes a join over wss, presenting the certificate its addresses name', async () => {
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [], tls: TEST_TLS });
    await server.ready;
    const client = await dial(server.port, undefined, 'wss');
    client.ws.send(JSON.stringify(joinFor(client, 'user-ada')));
    await until(() => client.inbox.some((m) => m.type === 'welcome'));
    expect(client.fingerprint).toBe(TEST_FP);
    client.ws.close();
  });

  it("drops another machine's connections past its rate before any TLS handshake, and keeps serving the rest", async () => {
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [], tls: TEST_TLS });
    await server.ready;
    remote.on = true;
    const port = server.port;
    const raw = await Promise.all(Array.from({ length: CONNECTION_RATE_LIMIT + 1 }, async () => {
      const tcp = connect(port, '127.0.0.1');
      await once(tcp, 'connect');
      return tcp;
    }));
    const dropped = (): number => raw.filter((tcp) => tcp.destroyed || tcp.readableEnded).length;
    raw.forEach((tcp) => tcp.on('end', () => tcp.destroy()).on('error', () => {}));
    await until(() => dropped() === 1);
    // A completed handshake on every other socket is the barrier: none of them was dropped behind the first.
    await Promise.all(raw.filter((tcp) => !tcp.destroyed).map((socket) => once(connectTls({ socket, rejectUnauthorized: false }), 'secureConnect')));

    expect(dropped()).toBe(1);
    raw.forEach((tcp) => tcp.destroy());
  });

  it('frees its port on close, so a restart binds it again', async () => {
    const port = await freePort();
    server = startSignalingServer({ port, joinSecret: '', allowedOrigins: [], tls: TEST_TLS });
    await server.ready;
    await dial(port, undefined, 'wss');
    await server.close();
    server = startSignalingServer({ port, joinSecret: '', allowedOrigins: [], tls: TEST_TLS });
    await expect(server.ready).resolves.toBeUndefined();
  });
});

describe('a connection ending', () => {
  it('a reconnect that evicts its own ghost gives back the address slot the ghost held', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    const welcomed: boolean[] = [];
    for (let i = 0; i <= MAX_CONNECTIONS_PER_IP; i++) {
      const { ws, inbox } = await joinAs('user-ada');
      welcomed.push(inbox.some((m) => m.type === 'welcome'));
      if (i === MAX_CONNECTIONS_PER_IP) ws.close();
    }

    expect(welcomed.indexOf(false)).toBe(-1);
  });

  it('a socket that errors, then closes, leaves its room once', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;
    const ada = await joinAs('user-ada', 'general');
    const bob = await joinAs('user-bob', 'general');

    // Past maxPayload, ws emits 'error' and then 'close' on the server's socket.
    ada.ws.send('x'.repeat(MAX_WS_PAYLOAD + 1));
    await once(ada.ws, 'close');
    // The server's close of ada fires before ada's client hears it end.
    await roundTrip(bob);

    expect(bob.inbox.filter((m) => m.type === 'peer-left')).toHaveLength(1);
    bob.ws.close();
  });
});

describe('the join deadline', () => {
  it('terminates a socket that has not joined within the join deadline', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { ws } = await dial(server.port);
    ws.send(JSON.stringify({ type: 'ping' }));
    await once(ws, 'message');
    vi.advanceTimersByTime(JOIN_DEADLINE_MS);
    const [code] = await once(ws, 'close');

    expect(code).toBe(1006);
  });

  it('leaves a joined socket open past the join deadline', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const client = await dial(server.port);
    const { ws } = client;
    ws.send(JSON.stringify(joinFor(client, 'user-ada')));
    await once(ws, 'message');
    vi.advanceTimersByTime(JOIN_DEADLINE_MS);
    const pong = new Promise<void>((resolve) => ws.on('message', (data) => JSON.parse(String(data)).type === 'pong' && resolve()));
    ws.send(JSON.stringify({ type: 'ping' }));
    await pong;

    expect(ws.readyState).toBe(WebSocket.OPEN);
    ws.close();
  });
});

describe('a refused join', () => {
  it('closes a build below the protocol floor as outdated, before any welcome', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    for (const protocol of [undefined, 0]) {
      const { close, inbox } = await refusable({ protocol });
      expect(close?.code, String(protocol)).toBe(SERVER_CLOSE_CODES.outdated);
      expect(inbox).toEqual([]);
    }
    expect((await refusable({ protocol: 1 })).close).toBeNull();
  });

  it('closes a wrong or missing join secret as final, with a reason the client shows', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: 'hunter2', allowedOrigins: [] });
    await server.ready;

    for (const secret of [undefined, 'wrong']) {
      const { close } = await refusable({ secret, protocol: 1 });
      expect(close, String(secret)).toEqual({ code: SERVER_CLOSE_CODES.joinSecret, reason: 'Wrong or missing join secret.' });
    }
    expect((await refusable({ secret: 'hunter2', protocol: 1 })).close).toBeNull();
  });
});

describe('a replayed join', () => {
  it('refuses a join replayed with the proof another server was sent', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    const first = await dial(server.port);
    const join = joinFor(first, 'user-ada', { room: 'general', rooms: [{ id: 'general', box: 'QUJD'.repeat(12) }] });
    first.ws.send(JSON.stringify(join));
    await until(() => first.inbox.some((m) => m.type === 'welcome'));

    const replay = await dial(server.port);
    replay.ws.send(JSON.stringify(join));
    const otherHost = await dial(server.port);
    otherHost.ws.send(JSON.stringify({ ...join, proof: proofFor(otherHost, 'user-ada', 'space-1', { host: 'other.example' }) }));
    for (const { inbox } of [replay, otherHost]) await until(() => inbox.some((m) => m.type === 'join-denied'));

    for (const { inbox } of [replay, otherHost]) {
      expect(inbox.find((m) => m.type === 'join-denied')).toMatchObject({ reason: 'identity-conflict' });
    }
    await roundTrip(first);
    expect(first.ws.readyState).toBe(WebSocket.OPEN);
    expect([...(liveRooms.get('space-1:general')?.values() ?? [])].some((c) => c.peer.userId === userIdOf('user-ada'))).toBe(true);
    for (const { ws } of [first, replay, otherHost]) ws.close();
  });

  it('E1: closes a socket whose join proof fails, so its next join costs no second signature check', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    const forger = await dial(server.port);
    const forged = { ...joinFor(forger, 'user-ada'), proof: 'A'.repeat(86) };
    forger.ws.send(JSON.stringify(forged));
    forger.ws.send(JSON.stringify(forged));
    await until(() => forger.ws.readyState === WebSocket.CLOSED || forger.inbox.filter((m) => m.type === 'join-denied').length === 2);

    expect(forger.ws.readyState).toBe(WebSocket.CLOSED);
  });

  it('E2: counts a refused join instead of logging it, so a flood cannot replace the log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;
    log.mockClear();

    for (const fields of [{ proof: 'A'.repeat(86) }, { protocol: 0 }]) {
      let closed = false;
      const client = await dial(server.port, () => (closed = true));
      client.ws.send(JSON.stringify({ ...joinFor(client, 'user-ada'), ...fields }));
      await until(() => closed);
    }

    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('proves identity when the client dialed another host and port than the server bound', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    const host = '203.0.113.7:40000';
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`, { headers: { host } });
    const client: Client = { ws, inbox: [], host, nonce: '' };
    ws.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerMessage;
      if (msg.type === 'challenge') client.nonce = msg.nonce;
      else client.inbox.push(msg);
    });
    await once(ws, 'open');
    await until(() => client.nonce !== '');
    ws.send(JSON.stringify(joinFor(client, 'user-ada')));
    await until(() => client.inbox.some((m) => m.type === 'welcome' || m.type === 'join-denied'));

    expect(client.inbox.some((m) => m.type === 'welcome')).toBe(true);
    ws.close();
  });
});

describe('a server told which Spaces it hosts', () => {
  const hostedServer = async (hosted?: NonNullable<Parameters<typeof startSignalingServer>[0]['hosted']>, seed: SpaceSeed[] = []): Promise<number> => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [], hosted });
    await server.ready;
    server.seed(seed);
    return server.port;
  };

  /** What `check-space` answers a socket on this port. */
  async function statusOf(port: number, spaceId: string): Promise<ServerMessage | undefined> {
    const client = await dial(port);
    client.ws.send(JSON.stringify({ type: 'check-space', spaceId }));
    await until(() => client.inbox.some((m) => m.type === 'space-status'));
    client.ws.close();
    return client.inbox.find((m) => m.type === 'space-status');
  }

  it('answers another machine as if a Space it does not serve were unknown, and closes a join to it', async () => {
    const port = await hostedServer({ serves: (id) => id === 'mine' });
    remote.on = true;

    expect(await statusOf(port, 'theirs')).toMatchObject({ exists: false, reason: 'not-found' });
    const { close, inbox } = await (async () => {
      let closed: { code: number; reason: string } | null = null;
      const client = await dial(port, (code, reason) => (closed = { code, reason }));
      client.ws.send(JSON.stringify(joinFor(client, 'user-ada', { spaceId: 'theirs', rooms: [] })));
      await until(() => closed !== null || client.inbox.some((m) => m.type === 'welcome'));
      return { close: closed as { code: number; reason: string } | null, inbox: client.inbox };
    })();
    expect(close?.code).toBe(1008);
    expect(inbox.some((m) => m.type === 'welcome')).toBe(false);
  });

  describe('a backup host standing by', () => {
    /** Whether a probe socket got an answer or was closed without one. */
    async function probe(port: number, spaceId: string): Promise<'answered' | 'closed'> {
      let closed = false;
      const client = await dial(port, () => (closed = true));
      client.ws.send(JSON.stringify({ type: 'check-space', spaceId }));
      await until(() => closed || client.inbox.some((m) => m.type === 'space-status'));
      client.ws.close();
      // An answered probe is closed right after its answer too.
      return client.inbox.some((m) => m.type === 'space-status') ? 'answered' : 'closed';
    }

    it("refuses another machine's probe and join while a higher host holds the Space", async () => {
      const standby = vi.fn(async () => true);
      const port = await hostedServer({ serves: () => true, standby }, [seedOf({ id: 'mine' })]);
      remote.on = true;

      expect(await probe(port, 'mine')).toBe('closed');
      const { ws, inbox } = await joinAs('user-ada', null, port, { spaceId: 'mine' });
      expect(inbox.some((m) => m.type === 'welcome')).toBe(false);
      expect(ws.readyState).toBe(WebSocket.CLOSED);
      expect(standby).toHaveBeenCalledWith('mine');
    });

    it('serves another machine once no higher host holds the Space', async () => {
      const port = await hostedServer({ serves: () => true, standby: async () => false }, [seedOf({ id: 'mine' })]);
      remote.on = true;

      expect(await probe(port, 'mine')).toBe('answered');
      expect((await joinAs('user-ada', null, port, { spaceId: 'mine' })).inbox.some((m) => m.type === 'welcome')).toBe(true);
    });

    it("never asks for this PC's own client, and admits anyone once the Space is live here", async () => {
      const standby = vi.fn(async () => true);
      const port = await hostedServer({ serves: () => true, standby }, [seedOf({ id: 'mine' })]);

      expect((await joinAs('user-ada', null, port, { spaceId: 'mine' })).inbox.some((m) => m.type === 'welcome')).toBe(true);
      remote.on = true;
      expect((await joinAs('user-bob', null, port, { spaceId: 'mine' })).inbox.some((m) => m.type === 'welcome')).toBe(true);
      expect(standby).not.toHaveBeenCalled();
    });

    it("starts a locked Space's grace at a backup's takeover, not at its seed", async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const port = await hostedServer({ serves: () => true, standby: async () => false, backup: () => true }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger({ switches: { locked: true } }) })]);
      vi.setSystemTime(Date.now() + ROSTER_EXPIRY_MS + 1000);
      remote.on = true;
      expect((await joinAs('user-bob', null, port, { spaceId: 'mine' })).inbox.some((m) => m.type === 'welcome')).toBe(true);
    });

    it("keeps the seed's grace on a primary, so the same late stranger is refused there", async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const port = await hostedServer({ serves: () => true, standby: async () => false }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger({ switches: { locked: true } }) })]);
      vi.setSystemTime(Date.now() + ROSTER_EXPIRY_MS + 1000);
      remote.on = true;
      const client = await dial(port);
      client.ws.send(JSON.stringify(joinFor(client, 'user-bob', { spaceId: 'mine', rooms: [] })));
      await until(() => client.inbox.some((m) => m.type === 'welcome' || m.type === 'join-denied'));
      client.ws.close();
      expect(client.inbox.find((m) => m.type === 'join-denied')).toMatchObject({ reason: 'space-locked' });
    });

    it('handles what a client sends right after a join that waits on the gate', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      // A real probe answers over the network, so the join waits on it.
      const standby = (): Promise<boolean> => new Promise((resolve) => setTimeout(() => resolve(false), 50));
      const port = await hostedServer({ serves: () => true, standby }, [seedOf({ id: 'mine' })]);
      remote.on = true;
      const client = await dial(port);
      client.ws.send(JSON.stringify(joinFor(client, 'user-ada', { spaceId: 'mine', rooms: [] })));
      // What the Local Peer replays after every join: each mirror the join does not carry.
      client.ws.send(JSON.stringify({ type: 'mic-state', muted: true }));
      await until(() => client.inbox.some((m) => m.type === 'welcome'));
      await roundTrip(client);
      // The dispatcher is mocked to throw, so a message that reached it is logged and a dropped one is not.
      expect(errors).toHaveBeenCalledWith(expect.stringContaining('mic-state'), expect.any(Error));
      client.ws.close();
    });

    it("drops a Space's connections with a code that walks on", async () => {
      const port = await hostedServer({ serves: () => true }, [seedOf({ id: 'mine' })]);
      let code = 0;
      const client = await dial(port, (c) => (code = c));
      client.ws.send(JSON.stringify(joinFor(client, 'user-ada', { spaceId: 'mine', rooms: [] })));
      await until(() => client.inbox.some((m) => m.type === 'welcome'));
      server!.drop('mine');
      await until(() => code !== 0);
      expect(code).toBe(1008);
    });
  });

  it('reports a successful join to `joined`, and a refused one not at all', async () => {
    const joined = vi.fn();
    const port = await hostedServer({ serves: (id) => id === 'mine', joined });
    remote.on = true;

    await joinAs('user-ada', null, port, { spaceId: 'theirs' });
    expect(joined).not.toHaveBeenCalled();

    const { ws } = await joinAs('user-bob', null, port, { spaceId: 'mine' });
    expect(joined).toHaveBeenCalledTimes(1);
    expect(joined).toHaveBeenCalledWith(expect.any(String));
    ws.close();
  });

  it('knows a seeded Space with its owner before anyone joins', async () => {
    const port = await hostedServer({ serves: (id) => id === 'mine' }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada') })]);
    remote.on = true;

    expect(await statusOf(port, 'mine')).toMatchObject({ exists: true });
    const { inbox } = await joinAs('user-bob', null, port, { spaceId: 'mine' });
    expect(inbox.find((m) => m.type === 'welcome')).toMatchObject({ ownerId: userIdOf('user-ada') });
  });

  it('lets the host own loopback open any Space', async () => {
    const port = await hostedServer({ serves: (id) => id === 'mine' });

    const { inbox } = await joinAs('user-ada', null, port, { spaceId: 'theirs' });
    expect(inbox.some((m) => m.type === 'welcome')).toBe(true);
  });

  it('keeps a Space known but unowned when its seeded owner is not an identity key', async () => {
    const port = await hostedServer({ serves: () => true }, [seedOf({ id: 'mine', ownerId: 'not-a-key' })]);
    remote.on = true;

    expect(await statusOf(port, 'mine')).toMatchObject({ exists: true });
    const { inbox } = await joinAs('user-bob', null, port, { spaceId: 'mine' });
    expect(inbox.find((m) => m.type === 'welcome')).toMatchObject({ ownerId: null });
  });

  // Only the join can claim here: this file's dispatcher throws, and a claim on an owned Space is the smoke test's first-claim-wins.
  it('lets no joiner seed itself as owner of a Space seeded while running, before its host opens it', async () => {
    const port = await hostedServer({ serves: (id) => id === 'mine' || id === 'later' });
    server!.seed([seedOf({ id: 'later', ownerId: userIdOf('user-ada') })]);
    remote.on = true;

    const bob = await joinAs('user-bob', null, port, { spaceId: 'later', ownerId: userIdOf('user-bob') });
    expect(bob.inbox.find((m) => m.type === 'welcome')).toMatchObject({ ownerId: userIdOf('user-ada') });
    bob.ws.close();
  });

  it('keeps an owner it already holds when seeded again', async () => {
    const port = await hostedServer({ serves: () => true }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada') })]);
    server!.seed([seedOf({ id: 'mine', ownerId: userIdOf('user-bob') })]);
    remote.on = true;

    const { inbox } = await joinAs('user-cy', null, port, { spaceId: 'mine' });
    expect(inbox.find((m) => m.type === 'welcome')).toMatchObject({ ownerId: userIdOf('user-ada') });
  });

  describe("seeded from the host's own record", () => {
    const BOX = 'QUJD'.repeat(12);

    /** A join the server may deny: what it sent until a welcome or a denial. */
    async function tryJoin(label: string, port: number): Promise<ServerMessage[]> {
      const client = await dial(port);
      client.ws.send(JSON.stringify(joinFor(client, label, { spaceId: 'mine', rooms: [] })));
      await until(() => client.inbox.some((m) => m.type === 'welcome' || m.type === 'join-denied'));
      client.ws.close();
      return client.inbox;
    }

    it('denies a user the seeded ledger bans before any owner has connected', async () => {
      const port = await hostedServer({ serves: () => true }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger({ bans: [{ userId: userIdOf('user-bob'), nameBox: BOX }] }) })]);

      expect((await tryJoin('user-bob', port)).find((m) => m.type === 'join-denied')).toMatchObject({ reason: 'banned' });
      expect((await tryJoin('user-cy', port)).some((m) => m.type === 'welcome')).toBe(true);
    });

    it('admits a stranger to a seeded lock within the grace window of the seed and refuses after it', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const port = await hostedServer({ serves: () => true }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger({ switches: { locked: true } }) })]);

      expect((await tryJoin('user-bob', port)).some((m) => m.type === 'welcome')).toBe(true);
      vi.setSystemTime(Date.now() + ROSTER_EXPIRY_MS + 1000);
      expect((await tryJoin('user-cy', port)).find((m) => m.type === 'join-denied')).toMatchObject({ reason: 'space-locked' });
    });

    it('overwrites nothing when seeded again', async () => {
      const port = await hostedServer({ serves: () => true }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger({ bans: [{ userId: userIdOf('user-bob'), nameBox: BOX }] }), spaceNameBox: 'first', rooms: [{ id: 'general', box: BOX }] })]);
      server!.seed([seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger(), spaceNameBox: 'second', rooms: [{ id: 'other', box: BOX }] })]);

      expect((await tryJoin('user-bob', port)).find((m) => m.type === 'join-denied')).toMatchObject({ reason: 'banned' });
      const welcome = (await tryJoin('user-cy', port)).find((m) => m.type === 'welcome');
      expect(welcome).toMatchObject({ spaceNameBox: 'first', rooms: [{ id: 'general' }] });
    });

    it('adopts the next seed after forget, keeping the owner and the ledger', async () => {
      const ban = { userId: userIdOf('user-bob'), nameBox: BOX };
      const port = await hostedServer({ serves: () => true }, [
        seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger({ bans: [ban] }), spaceNameBox: 'first', bannerBox: 'B1', uiAccentBox: 'A1', rooms: [{ id: 'general', box: BOX }] }),
      ]);
      server!.forget('mine');
      server!.seed([seedOf({ id: 'mine', ownerId: userIdOf('user-cy'), ledger: adaLedger(), spaceNameBox: 'second', bannerBox: 'B2', uiAccentBox: 'A2', rooms: [{ id: 'other', box: BOX }] })]);

      expect((await tryJoin('user-bob', port)).find((m) => m.type === 'join-denied')).toMatchObject({ reason: 'banned' });
      const welcome = (await tryJoin('user-dee', port)).find((m) => m.type === 'welcome');
      expect(welcome).toMatchObject({ ownerId: userIdOf('user-ada'), spaceNameBox: 'second', bannerBox: 'B2', uiAccentBox: 'A2', rooms: [{ id: 'other' }] });
    });

    it('snapshots what a seed put in, and nothing for an unknown Space', async () => {
      const seed = seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger(), fallbackUrls: ['wss://b'], rooms: [{ id: 'general', box: BOX }], spaceNameBox: 'NAME', bannerBox: 'BANNER' });
      await hostedServer({ serves: () => true }, [seed]);

      expect(server!.snapshot('nope')).toBeNull();
      const snap = server!.snapshot('mine')!;
      expect(snap).toMatchObject({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: seed.ledger, fallbackUrls: ['wss://b'], rooms: seed.rooms, spaceNameBox: 'NAME', bannerBox: 'BANNER' });
      expect(snap.uiAccentBox).toBeUndefined();
    });

    it("takes its host's addresses as the backup list, skips an unchanged one, and leaves one a ledger composes", async () => {
      const changed = vi.fn();
      await hostedServer({ serves: () => true, changed }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada') })]);
      server!.setFallbacks('mine', ['wss://a']);
      expect(server!.snapshot('mine')!.fallbackUrls).toEqual(['wss://a']);
      expect(changed).toHaveBeenCalledWith('mine');

      changed.mockClear();
      server!.setFallbacks('mine', ['wss://a']);
      expect(changed).not.toHaveBeenCalled();

      server!.seed([seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), ledger: adaLedger({ hosts: [{ url: 'wss://fixed' }] }) })]);
      server!.setFallbacks('mine', ['wss://b']);
      expect(server!.snapshot('mine')!.fallbackUrls).toEqual(['wss://a']);
    });

    describe('tells the embedder when a join seeds', () => {
      const seededBy = async (fields: Record<string, unknown>): Promise<ReturnType<typeof vi.fn>> => {
        const changed = vi.fn();
        const port = await hostedServer({ serves: () => true, changed });
        changed.mockClear();
        await joinAs('user-bob', null, port, { spaceId: 'mine', rooms: [], ...fields });
        return changed;
      };

      it('the first owner of a Space it holds none for', async () => {
        expect(await seededBy({ ownerId: userIdOf('user-ada') })).toHaveBeenCalledWith('mine');
      });

      it('the room list of a Space it holds none for', async () => {
        expect(await seededBy({ rooms: [{ id: 'general', box: BOX }] })).toHaveBeenCalledWith('mine');
      });

      it('a banner of a Space holding none', async () => {
        expect(await seededBy({ bannerBox: BOX })).toHaveBeenCalledWith('mine');
      });
    });

    it("puts the seeded rooms, name, banner and accent in a fresh joiner's welcome", async () => {
      const port = await hostedServer({ serves: () => true }, [seedOf({ id: 'mine', ownerId: userIdOf('user-ada'), rooms: [{ id: 'general', box: BOX }], spaceNameBox: 'NAME', bannerBox: 'BANNER', uiAccentBox: 'ACCENT' })]);

      expect((await tryJoin('user-bob', port)).find((m) => m.type === 'welcome')).toMatchObject({ rooms: [{ id: 'general' }], spaceNameBox: 'NAME', bannerBox: 'BANNER', uiAccentBox: 'ACCENT' });
    });
  });

  it('changes nothing when unset', async () => {
    const port = await hostedServer();
    remote.on = true;

    expect(await statusOf(port, 'new-space')).toMatchObject({ exists: false, reason: 'not-found' });
    const { inbox } = await joinAs('user-ada', null, port, { spaceId: 'new-space' });
    expect(inbox.some((m) => m.type === 'welcome')).toBe(true);
  });
});

describe('the frame cap', () => {
  it('welcomes the largest legal join: a full avatar, banner and clip manifest, and every room', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;
    const box = (length: number): string => 'A'.repeat(length);
    const join = {
      protocol: 2,
      nameBox: box(wireCap(SEALED_TEXT_MAX_LEN)),
      statusBox: box(wireCap(SEALED_STATUS_MAX_LEN)),
      avatarBox: box(SEALED_AVATAR_MAX_LEN),
      voiceBox: box(wireCap(SEALED_TEXT_MAX_LEN)),
      accentBox: box(wireCap(SEALED_TEXT_MAX_LEN)),
      bannerBox: box(SEALED_BANNER_MAX_LEN),
      uiAccentBox: box(wireCap(SEALED_TEXT_MAX_LEN)),
      rooms: Array.from({ length: MAX_ROOMS }, (_, i) => ({
        id: `${i}`.padStart(MAX_ID_LEN, 'r'),
        box: box(wireCap(SEALED_ROOM_MAX_LEN)),
        userLimit: 8,
        featuresOff: ['soundboard', 'chat', 'reactions'],
      })),
      soundboardBox: box(SEALED_SOUNDBOARD_MAX_LEN),
      whisperKey: `${'A'.repeat(43)}=.${'B'.repeat(43)}=.${'s'.repeat(86)}`,
    };
    expect(Buffer.byteLength(JSON.stringify({ type: 'join', spaceId: 'space-1', ...join }))).toBeLessThanOrEqual(MAX_WS_PAYLOAD);
    expect((await refusable(join)).close).toBeNull();
  });
});

/** A client that completes the WebSocket upgrade and then never answers a close frame, as an abusive one may. */
async function silentUpgrade(port: number): Promise<Socket> {
  const sock = connect(port, '127.0.0.1');
  await once(sock, 'connect');
  sock.write(['GET / HTTP/1.1', 'Host: 127.0.0.1', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version: 13', '', ''].join('\r\n'));
  await once(sock, 'data');
  return sock;
}

describe('one abusive address', () => {
  afterEach(() => {
    vi.doUnmock('./config');
    vi.resetModules();
  });

  it('keeps the sockets the per-address cap refused out of the global cap, so a stranger is still admitted', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.resetModules();
    vi.doMock('./config', async (importOriginal) => ({ ...(await importOriginal<typeof import('./config')>()), MAX_CONNECTIONS: 3, MAX_CONNECTIONS_PER_IP: 1 }));
    const { startSignalingServer: start } = await import('./server');
    const own = start({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await own.ready;
    // One admitted socket, then two the per-address cap refuses and which never answer the close.
    const silent = [await silentUpgrade(own.port), await silentUpgrade(own.port), await silentUpgrade(own.port)];

    const stranger = new WebSocket(`ws://127.0.0.1:${own.port}`, { headers: { 'x-forwarded-for': '203.0.113.7' } });
    let close: string | null = null;
    let ponged = false;
    stranger.on('close', (_code, reason) => (close = String(reason)));
    stranger.on('message', (data) => (ponged = JSON.parse(String(data)).type === 'pong'));
    await once(stranger, 'open');
    // A refusal terminates in the connection handler, before the server reads anything the socket sends.
    stranger.send(JSON.stringify({ type: 'ping' }));
    await until(() => close !== null || ponged);
    for (const sock of silent) sock.destroy();
    stranger.close();
    await own.close();

    expect(close).toBeNull();
  });

  it('refuses sockets past the cap its config sets, as the in-app server sets a far lower one', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const own = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [], maxConnections: 1 });
    await own.ready;
    const first = await dial(own.port);
    const second = new WebSocket(`ws://127.0.0.1:${own.port}`);
    const [code] = await once(second, 'close');
    first.ws.close();
    await own.close();

    expect(code).toBe(1006);
  });

  it('drops a socket that stopped reading rather than buffer its replies until the heartbeat', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.resetModules();
    vi.doUnmock('./handlers/dispatch');
    const { startSignalingServer: start } = await import('./server');
    const { spaceConnections } = await import('./state');
    const own = start({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await own.ready;
    const open = async (userId: string, room: string | null, avatarBox?: string) => {
      return joinAs(userId, room, own.port, { avatarBox });
    };
    // Three full avatars in the room: every welcome into it carries all three.
    const inside = [];
    for (const name of ['a', 'b', 'c']) inside.push(await open(`user-${name}`, 'general', 'A'.repeat(SEALED_AVATAR_MAX_LEN)));
    const reader = inside[0]!;
    const toggler = await open('user-t', null);
    (toggler.ws as unknown as { _socket: Socket })._socket.pause();

    const TOGGLES = 90;
    for (let i = 0; i < TOGGLES; i++) {
      toggler.ws.send(JSON.stringify({ type: 'join-room', room: 'general' }));
      toggler.ws.send(JSON.stringify({ type: 'join-room', room: null }));
    }
    const togglerConn = () => [...(spaceConnections.get('space-1')?.values() ?? [])].find((c) => c.peer.userId === userIdOf('user-t'));
    const deadline = Date.now() + 4_000;
    while (togglerConn() && reader.inbox.filter((m) => m.type === 'peer-left').length < TOGGLES && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    const conn = togglerConn();
    // Gone means the server dropped it, holding nothing.
    const buffered = conn?.socket.bufferedAmount ?? 0;
    for (const { ws } of [...inside, toggler]) ws.terminate();
    await own.close();

    expect(conn).toBeUndefined();
    expect(buffered).toBeLessThanOrEqual(16 * 1024 * 1024);
  });
});

describe('a socket the server closed', () => {
  afterEach(() => vi.resetModules());

  /** A fresh server with the real handlers, and a join on it. */
  async function realServer() {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.resetModules();
    vi.doUnmock('./handlers/dispatch');
    const { startSignalingServer: start } = await import('./server');
    const { rooms } = await import('./state');
    const own = start({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await own.ready;
    const open = (label: string, room: string | null, owner?: string) =>
      joinAs(label, room, own.port, { ownerId: owner && userIdOf(owner) });
    /** A modified client: it stops reading, so it never sees or answers a close frame, and goes on sending. */
    const deafen = (ws: WebSocket) => (ws as unknown as { _socket: Socket })._socket.pause();
    /** The owner's signed ledger banning `label`, as its client writes one. */
    const banning = (label: string): string => {
      const body = { gen: 0, rev: 1, hosts: [], bans: [{ userId: userIdOf(label), nameBox: '' }], switches: {} };
      const sig = sign(null, Buffer.from(ledgerStatement('space-1', body)), identityOf('user-owner').privateKey).toString('base64url');
      return JSON.stringify({ type: 'set-ledger', ledger: { ...body, sig } });
    };
    /** Reads again and answers the close, which the server reads only after everything sent before it. */
    const hearClose = async (ws: WebSocket) => {
      const closed = once(ws, 'close');
      (ws as unknown as { _socket: Socket })._socket.resume();
      await closed;
    };
    return { own, rooms, open, deafen, hearClose, banning };
  }

  // Two third-party hosts keep this log: a Space id is half an invite code, and a userId is the same in every Space.
  it('logs a ban and the joins and leaves around it by tag, naming no Space, room or user', async () => {
    const { own, open, banning } = await realServer();
    const owner = await open('user-owner', 'general', 'user-owner');
    const member = await open('user-member', 'general');
    member.ws.send(JSON.stringify({ type: 'join-room', room: null }));
    await roundTrip(member);

    owner.ws.send(banning('user-member'));
    await once(member.ws, 'close');
    owner.ws.terminate();
    await own.close();

    const printed = vi.mocked(console.log).mock.calls.flat().join('\n');
    expect(printed).toMatch(/\[join\] \S{8} \(\S+\) p1 -> room \S{8} /);
    expect(printed).toMatch(/\[ledger\] space \S{8} adopted gen 0 rev 1$/m);
    for (const id of ['space-1', 'general', userIdOf('user-owner'), userIdOf('user-member')]) expect(printed, id).not.toContain(id);
  });

  it('takes no kick from a banned moderator whose client ignores the close frame', async () => {
    const { own, open, deafen, hearClose, banning } = await realServer();
    const owner = await open('user-owner', null, 'user-owner');
    // First into the room, so its moderator.
    const mod = await open('user-mod', 'general');
    const bystander = await open('user-bystander', 'general');
    deafen(mod.ws);

    owner.ws.send(banning('user-mod'));
    await until(() => owner.inbox.some((m) => m.type === 'ban-state'));
    mod.ws.send(JSON.stringify({ type: 'kick-user', userId: userIdOf('user-bystander'), scope: 'room' }));
    await hearClose(mod.ws);
    await roundTrip(bystander);
    for (const { ws } of [owner, bystander]) ws.terminate();
    await own.close();

    expect(bystander.inbox.some((m) => m.type === 'kicked')).toBe(false);
  });

  it('leaves no phantom in a room when an evicted ghost socket sends join-room before its close lands', async () => {
    const { own, rooms, open, deafen, hearClose } = await realServer();
    const bystander = await open('user-bystander', 'general');
    const first = await open('user-eve', null);
    deafen(first.ws);
    // The same user again: the join's ghost cleanup closes the first socket and disconnects it.
    const second = await open('user-eve', null);
    first.ws.send(JSON.stringify({ type: 'join-room', room: 'general' }));
    await hearClose(first.ws);
    const inside = [...(rooms.get('space-1:general')?.values() ?? [])].map((c) => c.peer.userId);
    for (const { ws } of [bystander, second]) ws.terminate();
    await own.close();

    expect(inside).toEqual([userIdOf('user-bystander')]);
  });

  // The join row reads a junk bannerBox as null, which must not pin a restarted Space to no banner.
  it('leaves a junk join bannerBox unseeded, so a later joiner seeds the real banner', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.resetModules();
    vi.doUnmock('./handlers/dispatch');
    const { startSignalingServer: start } = await import('./server');
    const own = start({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await own.ready;
    const joinWith = (label: string, extra: Record<string, unknown>) => joinAs(label, null, own.port, { rooms: [], ...extra });
    const realBanner = 'A'.repeat(200);
    // A fresh Space (as right after a restart). Eve lands first with an unparseable banner.
    const eve = await joinWith('user-eve', { bannerBox: '###not-base64###' });
    const member = await joinWith('user-m', { bannerBox: realBanner });
    const welcome = member.inbox.find((m) => m.type === 'welcome') as Extract<ServerMessage, { type: 'welcome' }>;
    for (const { ws } of [eve, member]) ws.terminate();
    await own.close();

    expect(welcome.bannerBox).toBe(realBanner);
  });
});
