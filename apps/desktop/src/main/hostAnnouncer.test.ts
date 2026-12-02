import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import type { SpaceInfo } from '@chickadee/shared';
import { createHostAnnouncer } from './hostAnnouncer';
import { mintHostTls } from './hostTlsLogic';
import { mintIdentity } from './identityLogic';

const mine = mintHostTls();
const peers = [mintHostTls(), mintHostTls()];
const me = mintIdentity();
const self = { userId: me.userId, identitySeed: me.identitySeed, fp: mine.fp };
const grant = { userId: me.userId, fp: mine.fp };
const box = (fp: string) => ({ userId: 'b'.repeat(43), fp });
const ledgerOf = (...hosts: { userId: string; fp: string }[]) => ({ gen: 0, rev: 1, hosts, bans: [], switches: {}, sig: 's' });
const space = (over: object): SpaceInfo => ({ ownerId: 'owner', ...over }) as unknown as SpaceInfo;

interface Fake {
  port: number;
  /** How many `check-space` it has been asked. */
  asked: number;
  got: { spaceId: string; urls: string[]; sig: string }[];
  accept: boolean;
  stop: () => Promise<void>;
}
let fakes: Fake[] = [];

/** A real wss server under `cert` that says every Space exists and acks every host-addresses. */
async function fake(cert: { cert: string; key: string }): Promise<Fake> {
  const server = createServer(cert);
  const wss = new WebSocketServer({ server });
  const out: Fake = {
    port: 0,
    asked: 0,
    got: [],
    accept: true,
    stop: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => wss.close(resolve));
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  wss.on('connection', (socket) =>
    socket.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as { type: string; spaceId: string; urls: string[]; sig: string };
      if (msg.type === 'check-space') {
        out.asked += 1;
        socket.send(JSON.stringify({ type: 'space-status', spaceId: msg.spaceId, exists: true }));
      } else if (msg.type === 'host-addresses') {
        out.got.push(msg);
        socket.send(JSON.stringify({ type: 'host-addresses-ack', spaceId: msg.spaceId, accepted: out.accept }));
      }
    }),
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  out.port = (server.address() as AddressInfo).port;
  fakes.push(out);
  return out;
}
const at = (f: Fake, fp: string) => `wss://127.0.0.1:${f.port}/?fp=${fp}`;
const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !done(); i++) await new Promise((resolve) => setImmediate(resolve));
  expect(done()).toBe(true);
};
const settle = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(fakes.map((f) => f.stop()));
  fakes = [];
});

describe('the standby probe', () => {
  const announcerFor = (...spaces: SpaceInfo[]) => createHostAnnouncer({ served: () => spaces, self: () => self, own: () => null });
  /** A backed-up Space whose primary is `above`, at an address naming certificate `cert`. */
  const backedUp = (id: string, above: Fake, cert: string) =>
    space({ id, backupHost: true, customSignalingUrl: at(above, cert), ledger: ledgerOf(box(cert), grant) });

  it('stands by for a hosted Space the ledger ranks second', async () => {
    const above = await fake(peers[0]!);
    const announcer = announcerFor(space({ id: 'h', hosted: true, fallbackSignalingUrls: [at(above, peers[0]!.fp)], ledger: ledgerOf(box(peers[0]!.fp), grant) }));
    expect(await announcer.standsBy('h')).toBe(true);
    expect(above.asked).toBe(1);
  });

  it('never stands by for a granted backup the ledger ranks first, nor for an unserved Space', async () => {
    const above = await fake(peers[0]!);
    const announcer = announcerFor(space({ id: 'g', backupHost: true, fallbackSignalingUrls: [at(above, peers[0]!.fp)], ledger: ledgerOf(grant, box(peers[0]!.fp)) }));
    expect(await announcer.standsBy('g')).toBe(false);
    expect(await announcer.standsBy('unknown')).toBe(false);
    expect(above.asked).toBe(0);
  });

  it('stands by while the host above, under the certificate its address names, says the Space holds there', async () => {
    const above = await fake(peers[0]!);
    expect(await announcerFor(backedUp('b1', above, peers[0]!.fp)).standsBy('b1')).toBe(true);
    expect(above.asked).toBe(1);
  });

  it('asks nothing of a server whose certificate is not the one its address names', async () => {
    const above = await fake(peers[0]!);
    expect(await announcerFor(backedUp('b2', above, 'Z'.repeat(43))).standsBy('b2')).toBe(false);
    expect(above.asked).toBe(0);
  });

  it('answers a second ask inside the cache window without asking again', async () => {
    const above = await fake(peers[0]!);
    const announcer = announcerFor(backedUp('b3', above, peers[0]!.fp));
    expect(await announcer.standsBy('b3')).toBe(true);
    expect(await announcer.standsBy('b3')).toBe(true);
    expect(above.asked).toBe(1);
  });

  it('asks again after a reset', async () => {
    const above = await fake(peers[0]!);
    const announcer = announcerFor(backedUp('b4', above, peers[0]!.fp));
    await announcer.standsBy('b4');
    announcer.reset();
    await announcer.standsBy('b4');
    expect(above.asked).toBe(2);
  });
});

describe('publishing the granted addresses', () => {
  const ledger = (fps: string[]) => ledgerOf(...fps.map((fp) => ({ userId: me.userId, fp })));
  const hostedSpace = (id = 'h', fps = [mine.fp]) => space({ id, ownerId: me.userId, hosted: true, ledger: ledger(fps) });
  /** An announcer over `spaces` whose own server is `own`, or not running when absent. */
  const announcerFor = (spaces: SpaceInfo[], own?: Fake) => createHostAnnouncer({ served: () => spaces, self: () => self, own: () => (own ? at(own, mine.fp) : null) });
  const urlsOf = (own: Fake) => [`wss://192.168.2.5:${own.port}/?fp=${mine.fp}`];

  it('sends a hosted granted Space to this PC own server, signed, once', async () => {
    const own = await fake(mine);
    const announcer = announcerFor([hostedSpace()], own);
    announcer.announce(urlsOf(own));
    await until(() => own.got.length === 1);
    expect(own.got[0]).toMatchObject({ spaceId: 'h', urls: urlsOf(own) });
    expect(own.got[0]!.sig).toHaveLength(86);
    announcer.announce(urlsOf(own));
    await settle();
    expect(own.got).toHaveLength(1);
  });

  it('sends a backed-up Space down its walk minus its own address, the first server that accepts winning', async () => {
    const refuses = await fake(peers[0]!);
    refuses.accept = false;
    const own = await fake(mine);
    const accepts = await fake(peers[1]!);
    const later = await fake(peers[1]!);
    const backup = space({
      id: 'b',
      backupHost: true,
      customSignalingUrl: at(refuses, peers[0]!.fp),
      fallbackSignalingUrls: [at(own, mine.fp), at(accepts, peers[1]!.fp), at(later, peers[1]!.fp)],
      // Another host ranks first, so this PC is a backup and walks.
      ledger: ledger([peers[0]!.fp, mine.fp]),
    });
    announcerFor([backup], own).announce(urlsOf(own));
    await until(() => accepts.got.length === 1);
    expect(refuses.got).toHaveLength(1);
    expect(own.got).toHaveLength(0);
    expect(later.got).toHaveLength(0);
  });

  it('sends nothing for a Space whose ledger does not grant this PC', async () => {
    const own = await fake(mine);
    announcerFor([hostedSpace('n', [peers[0]!.fp])], own).announce(urlsOf(own));
    await settle();
    expect(own.got).toHaveLength(0);
  });

  it('sends nothing while its own server is not running', async () => {
    const own = await fake(mine);
    announcerFor([hostedSpace()]).announce(urlsOf(own));
    await settle();
    expect(own.got).toHaveLength(0);
  });

  it('sends a changed address list again', async () => {
    const own = await fake(mine);
    const announcer = announcerFor([hostedSpace()], own);
    announcer.announce(urlsOf(own));
    await until(() => own.got.length === 1);
    announcer.announce([...urlsOf(own), 'wss://home.example.com:1/']);
    await until(() => own.got.length === 2);
    expect(own.got[1]!.urls).not.toEqual(own.got[0]!.urls);
  });

  it('sends every grant again after a reset, though nothing changed', async () => {
    const own = await fake(mine);
    const announcer = announcerFor([hostedSpace()], own);
    announcer.announce(urlsOf(own));
    await until(() => own.got.length === 1);
    announcer.reset();
    announcer.announce(urlsOf(own));
    await until(() => own.got.length === 2);
  });

  it('retries a refused publish after 60 s with the last list, once', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const own = await fake(mine);
    own.accept = false;
    announcerFor([hostedSpace()], own).announce(urlsOf(own));
    await until(() => own.got.length === 1);
    await settle();
    own.accept = true;
    await vi.advanceTimersByTimeAsync(60_000);
    await until(() => own.got.length === 2);
    expect(own.got[1]!.urls).toEqual(own.got[0]!.urls);
    await vi.advanceTimersByTimeAsync(60_000);
    await settle();
    expect(own.got).toHaveLength(2);
  });

  it('drops a pending retry on reset', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const own = await fake(mine);
    own.accept = false;
    const announcer = announcerFor([hostedSpace()], own);
    announcer.announce(urlsOf(own));
    await until(() => own.got.length === 1);
    await settle();
    announcer.reset();
    own.accept = true;
    await vi.advanceTimersByTimeAsync(120_000);
    await settle();
    expect(own.got).toHaveLength(1);
  });
});
