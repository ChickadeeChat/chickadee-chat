import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { MAX_ID_LEN, type ServerMessage } from '@chickadee/shared';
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
