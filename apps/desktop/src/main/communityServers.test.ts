import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
  fetch: vi.fn<(url: string) => Promise<Response>>(),
  handlers: new Map<string, () => Promise<unknown>>(),
}));

vi.mock('electron', () => ({ net: { fetch: (url: string) => env.fetch(url) } }));
vi.mock('./config', () => ({ communityListUrl: () => 'https://list.example/servers.json' }));
vi.mock('./ipcHandle', () => ({
  handleInvoke: (channel: string, handler: () => Promise<unknown>) => env.handlers.set(channel, handler),
}));

const LIST = { servers: [{ name: 'EU', url: 'wss://eu.example', backups: [] }] };
const ok = (): Promise<Response> => Promise.resolve(new Response(JSON.stringify(LIST)));

describe('community server list', () => {
  beforeEach(async () => {
    vi.resetModules();
    env.fetch.mockReset();
    (await import('./communityServers')).configureCommunityServers();
  });

  const ask = (): Promise<unknown> => env.handlers.get('chickadee:community-servers')!();

  it('fetches once per run and parses the list', async () => {
    env.fetch.mockImplementation(ok);
    expect(await ask()).toEqual(LIST.servers);
    expect(await ask()).toEqual(LIST.servers);
    expect(env.fetch).toHaveBeenCalledTimes(1);
  });

  it('answers null on a failure and asks again next time', async () => {
    env.fetch.mockResolvedValueOnce(new Response('', { status: 404 })).mockImplementation(ok);
    expect(await ask()).toBeNull();
    expect(await ask()).toEqual(LIST.servers);
    expect(env.fetch).toHaveBeenCalledTimes(2);
  });
});
