import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { MAX_ID_LEN, type ServerMessage } from '@chickadee/shared';
import { MAX_CONNECTIONS_PER_IP, MAX_WS_PAYLOAD } from './config';
import { startSignalingServer, type RunningSignalingServer } from './server';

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
  ws.send(JSON.stringify({ type: 'join', spaceId: 'space-1', room, displayName: userId, userId, rooms: [{ id: 'general', label: 'General', icon: 'i' }], identityToken: `token-${userId}-0000` }));
  await until(() => inbox.some((m) => m.type === 'welcome') || ws.readyState === WebSocket.CLOSED);
  return { ws, inbox };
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
    ws.send(JSON.stringify({ type: 'join', spaceId: 'space-1', room: null, displayName: 'Ada', userId: 'user-ada', rooms: [], identityToken: 'token-user-ada-0000' }));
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
      { type: 'space-status', spaceId: '', exists: false },
      { type: 'space-status', spaceId: 'x'.repeat(MAX_ID_LEN), exists: false },
    ]);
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
