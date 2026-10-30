import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  MAX_ACTIVE_SOUNDBOARD_CLIPS,
  MAX_BANNER_DATA_URL_LEN,
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  MAX_ROOMS,
  MAX_SOUNDBOARD_CLIP_NAME_LEN,
  MAX_SOUNDBOARD_GROUP_NAME_LEN,
  SEALED_AVATAR_MAX_LEN,
  SEALED_STATUS_MAX_LEN,
  SEALED_TEXT_MAX_LEN,
  SERVER_CLOSE_CODES,
  type ServerMessage,
} from '@chickadee/shared';
import { MAX_CONNECTIONS_PER_IP, MAX_WS_PAYLOAD } from './config';
import { startSignalingServer, type RunningSignalingServer } from './server';

// Phase B's floor, so a join without a protocol version is the outdated build.
vi.mock('@chickadee/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@chickadee/shared')>()),
  MIN_PROTOCOL_VERSION: 1,
}));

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

let server: RunningSignalingServer | null = null;

/** A client's join to the Space, and everything the server sent it until it was welcomed or closed. */
async function joinAs(userId: string, room: string | null = null): Promise<{ ws: WebSocket; inbox: ServerMessage[] }> {
  const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`);
  const inbox: ServerMessage[] = [];
  ws.on('message', (data) => inbox.push(JSON.parse(String(data)) as ServerMessage));
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'join', spaceId: 'space-1', room, displayName: userId, userId, rooms: [{ id: 'general', label: 'General', icon: 'i' }], identityToken: `token-${userId}-0000`, protocol: 1 }));
  await until(() => inbox.some((m) => m.type === 'welcome') || ws.readyState === WebSocket.CLOSED);
  return { ws, inbox };
}

/** A join the server may refuse: how its socket closed (null if it was welcomed instead), and what it was sent first. */
async function refusable(fields: Record<string, unknown>): Promise<{ close: { code: number; reason: string } | null; inbox: ServerMessage[] }> {
  const ws = new WebSocket(`ws://127.0.0.1:${server!.port}`);
  const inbox: ServerMessage[] = [];
  let close: { code: number; reason: string } | null = null;
  ws.on('message', (data) => inbox.push(JSON.parse(String(data)) as ServerMessage));
  ws.on('close', (code, reason) => (close = { code, reason: String(reason) }));
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'join', spaceId: 'space-1', room: null, displayName: 'Ada', userId: 'user-ada', rooms: [], identityToken: 'token-user-ada-0000', ...fields }));
  await until(() => close !== null || inbox.some((m) => m.type === 'welcome'));
  ws.close();
  return { close, inbox };
}

afterEach(async () => {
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

    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    const inbox: ServerMessage[] = [];
    ws.on('message', (data) => inbox.push(JSON.parse(String(data)) as ServerMessage));
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'join', spaceId: 'space-1', room: null, displayName: 'Ada', userId: 'user-ada', rooms: [], identityToken: 'token-user-ada-0000', protocol: 1 }));
    await until(() => inbox.some((m) => m.type === 'welcome'));

    ws.send(JSON.stringify({ type: 'release-spotlight' }));
    ws.send(JSON.stringify({ type: 'ping' }));
    await until(() => inbox.some((m) => m.type === 'pong'));

    expect(errors).toHaveBeenCalledWith(expect.stringContaining('release-spotlight'), expect.any(Error));
    ws.close();
  });

  it('answers a check-space for a junk or over-long Space id with the id clamped', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;

    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    const inbox: ServerMessage[] = [];
    ws.on('message', (data) => inbox.push(JSON.parse(String(data)) as ServerMessage));
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'check-space', spaceId: { id: 'space-1' } }));
    ws.send(JSON.stringify({ type: 'check-space', spaceId: 'x'.repeat(500) }));
    await until(() => inbox.length === 2);

    expect(inbox).toEqual([
      { type: 'space-status', spaceId: '', exists: false, reason: 'not-found' },
      { type: 'space-status', spaceId: 'x'.repeat(MAX_ID_LEN), exists: false, reason: 'not-found' },
    ]);
    ws.close();
  });

  it('tells a check-space with the wrong join secret so, without saying whether the Space exists', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: 'pw', allowedOrigins: [] });
    await server.ready;

    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    const inbox: ServerMessage[] = [];
    ws.on('message', (data) => inbox.push(JSON.parse(String(data)) as ServerMessage));
    await once(ws, 'open');
    ws.send(JSON.stringify({ type: 'check-space', spaceId: 'space-1', secret: 'nope' }));
    await until(() => inbox.length === 1);

    expect(inbox).toEqual([{ type: 'space-status', spaceId: 'space-1', exists: false, reason: 'wrong-secret' }]);
    ws.close();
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
    await until(() => bob.inbox.some((m) => m.type === 'peer-left'));
    await new Promise((r) => setTimeout(r, 50));

    expect(bob.inbox.filter((m) => m.type === 'peer-left')).toHaveLength(1);
    bob.ws.close();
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

describe('the frame cap', () => {
  it('welcomes the largest legal join: a full avatar and banner, every room and clip', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    server = startSignalingServer({ port: await freePort(), joinSecret: '', allowedOrigins: [] });
    await server.ready;
    const box = (length: number): string => 'A'.repeat(length);
    const prefix = 'data:image/png;base64,';
    const wide = (n: number): string => String.fromCharCode(0x4e2d).repeat(n);
    const join = {
      protocol: 2,
      nameBox: box(SEALED_TEXT_MAX_LEN),
      statusBox: box(SEALED_STATUS_MAX_LEN),
      avatarBox: box(SEALED_AVATAR_MAX_LEN),
      voiceBox: box(SEALED_TEXT_MAX_LEN),
      accentBox: box(SEALED_TEXT_MAX_LEN),
      bannerDataUrl: prefix + box(Math.floor((MAX_BANNER_DATA_URL_LEN - prefix.length) / 4) * 4),
      uiAccentColor: '#ffffff',
      rooms: Array.from({ length: MAX_ROOMS }, (_, i) => ({
        id: `${i}`.padStart(MAX_ID_LEN, 'r'),
        label: wide(MAX_DISPLAY_NAME_LEN),
        icon: 'i'.repeat(128),
        userLimit: 8,
        featuresOff: ['soundboard', 'chat', 'reactions'],
      })),
      soundboardClips: Array.from({ length: MAX_ACTIVE_SOUNDBOARD_CLIPS }, (_, i) => ({
        hash: i.toString(16).padStart(64, '0'),
        name: wide(MAX_SOUNDBOARD_CLIP_NAME_LEN),
        durationMs: 10_000,
        sizeBytes: 256 * 1024,
        group: wide(MAX_SOUNDBOARD_GROUP_NAME_LEN),
        icon: 'bell',
        color: '#ffffff',
      })),
      whisperKey: `${'A'.repeat(43)}=.${'B'.repeat(43)}=`,
    };
    expect(Buffer.byteLength(JSON.stringify({ type: 'join', spaceId: 'space-1', ...join }))).toBeLessThanOrEqual(MAX_WS_PAYLOAD);
    expect((await refusable(join)).close).toBeNull();
  });
});
