// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ledgerStatement, ownerStatement, resetSettingsPatch, type SpaceInfo, type SpaceLedger } from '@chickadee/shared';
import type { OutboxMessage } from './outbox';

let receiveLedger: typeof import('./spaceLedger').receiveLedger;
let syncLedger: typeof import('./spaceLedger').syncLedger;
let writeLedger: typeof import('./spaceLedger').writeLedger;
let writeBan: typeof import('./spaceLedger').writeBan;
let writeGrant: typeof import('./spaceLedger').writeGrant;
let writeRevoke: typeof import('./spaceLedger').writeRevoke;
let writePrimary: typeof import('./spaceLedger').writePrimary;
let readSpace: typeof import('./spaceRecord').readSpace;
let writeSettings: typeof import('./settings').writeSettings;
let subscribeOutbox: typeof import('./outbox').subscribeOutbox;
let writePresence: typeof import('./presence').writePresence;
let resetPresence: typeof import('./presence').resetPresence;
let readToasts: typeof import('./toasts').readToasts;
let resetToasts: typeof import('./toasts').resetToasts;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings: () => {} } as unknown as typeof window.chickadee;
  ({ receiveLedger, syncLedger, writeLedger, writeBan, writeGrant, writePrimary, writeRevoke } = await import('./spaceLedger'));
  ({ readSpace } = await import('./spaceRecord'));
  ({ writeSettings } = await import('./settings'));
  ({ subscribeOutbox } = await import('./outbox'));
  ({ writePresence, resetPresence } = await import('./presence'));
  ({ readToasts, resetToasts } = await import('./toasts'));
});

async function mint(): Promise<{ userId: string; identitySeed: string; key: CryptoKey }> {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { userId: jwk.x!, identitySeed: jwk.d!, key: pair.privateKey };
}

const b64url = (bytes: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

type Pair = Awaited<ReturnType<typeof mint>>;

async function signed(owner: Pair, rev: number, over: Partial<SpaceLedger> = {}): Promise<SpaceLedger> {
  const body = { gen: 0, rev, hosts: [], bans: [], switches: {}, ...over };
  const sig = b64url(await crypto.subtle.sign('Ed25519', owner.key, new TextEncoder().encode(ledgerStatement('s1', body))));
  return { ...body, sig };
}

const BAN = { userId: 'bad', nameBox: 'NB' };
let owner: Pair;
let sent: OutboxMessage[];
let unsubscribe: () => void;

function setup(space: Partial<SpaceInfo>, me: Pair = owner): void {
  writeSettings({ ...resetSettingsPatch(), userId: me.userId, identitySeed: me.identitySeed, activeSpaceId: 's1', spaces: [{ id: 's1', name: 'S', rooms: [], ownerId: owner.userId, ...space }] });
}

beforeEach(async () => {
  owner = await mint();
  sent = [];
  unsubscribe = subscribeOutbox((m) => sent.push(m));
  resetPresence();
  resetToasts();
  writePresence((s) => ({ ...s, status: 'connected' }));
});

afterEach(() => unsubscribe());

describe('receiveLedger', () => {
  it("keeps a higher ledger the record's owner signed and refuses forged, other-generation and lower ones", async () => {
    setup({});
    const forged = await signed(await mint(), 5);
    await receiveLedger('s1', forged);
    await receiveLedger('s1', await signed(owner, 5, { gen: 1 }));
    expect(readSpace('s1')?.ledger).toBeUndefined();

    const good = await signed(owner, 5);
    await receiveLedger('s1', good);
    expect(readSpace('s1')?.ledger).toEqual(good);
    await receiveLedger('s1', await signed(owner, 4));
    expect(readSpace('s1')?.ledger).toEqual(good);
  });
});

describe('syncLedger', () => {
  it("has the owner sign a ledger from the record's bans and switches when none is held", async () => {
    setup({ bannedUsers: [BAN], locked: true });
    // As inside the welcome's listener, which runs before presence takes the welcome.
    writePresence((s) => ({ ...s, status: 'reconnecting' }));
    await syncLedger('s1', null);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ type: 'set-ledger', ledger: { gen: 0, bans: [BAN], switches: { locked: true, spaceChatOff: false } } });
  });

  it("signs a new owner's first ledger from the last owner's signed bans and switches, not from what a server said", async () => {
    const next = await mint();
    const sig = b64url(await crypto.subtle.sign('Ed25519', owner.key, new TextEncoder().encode(ownerStatement('s1', 1, next.userId))));
    // The last owner's ledger holds the ban and the lock; a server's ban-state and switch-state have since emptied the mirror.
    const last = await signed(owner, 7, { bans: [BAN], switches: { locked: true } });
    setup({ ownerId: next.userId, ownerChain: [{ gen: 1, ownerId: next.userId, sig }], ledger: last, bannedUsers: [], locked: false }, next);
    writePresence((s) => ({ ...s, status: 'reconnecting' }));
    await syncLedger('s1', null);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ type: 'set-ledger', ledger: { gen: 1, bans: [BAN], switches: { locked: true } } });
  });

  it('has a member carry a higher ledger than the welcome held', async () => {
    const member = await mint();
    setup({}, member);
    const mine = await signed(owner, 9);
    await receiveLedger('s1', mine);
    await syncLedger('s1', await signed(owner, 3));
    expect(sent).toEqual([{ type: 'seed-ledger', ledger: mine }]);
  });
});

describe('writeLedger', () => {
  it('sends nothing to a server that takes no ledgers, and says so', async () => {
    setup({});
    await syncLedger('s1', undefined);
    writeLedger((l) => l);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toEqual([]);
    expect(readToasts().map((t) => t.text)).toEqual(["Not saved · this Space's server is out of date"]);
  });

  it('sends nothing while reconnecting, and says so', async () => {
    setup({});
    await syncLedger('s1', null);
    await expect.poll(() => sent.length).toBe(1);
    writePresence((s) => ({ ...s, status: 'reconnecting' }));
    writeLedger((l) => l);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toHaveLength(1);
    expect(readToasts().map((t) => t.text)).toEqual(['Not saved · reconnecting']);
  });

  it('builds each write on the one before it', async () => {
    setup({});
    await syncLedger('s1', null);
    await expect.poll(() => sent.length).toBe(1);
    writeLedger((l) => ({ ...l, bans: [...l.bans, BAN] }));
    writeLedger((l) => ({ ...l, switches: { ...l.switches, locked: true } }));
    await expect.poll(() => sent.length).toBe(3);
    const [, first, second] = sent as { ledger: SpaceLedger }[];
    expect(first!.ledger.bans).toEqual([BAN]);
    expect(second!.ledger).toMatchObject({ bans: [BAN], switches: { locked: true } });
    expect(second!.ledger.rev).toBeGreaterThan(first!.ledger.rev);
  });

  it('puts the owner first on the first grant, caps the list at the host limit and drops a revoked entry', async () => {
    const fp = (c: string) => c.repeat(43);
    setup({});
    await syncLedger('s1', null);
    await expect.poll(() => sent.length).toBe(1);
    writeGrant('a'.repeat(43), fp('a'));
    writeGrant('b'.repeat(43), fp('b'));
    writeGrant('c'.repeat(43), fp('c'));
    // The owner's own host counts, so a fourth grant is refused and sends nothing.
    writeGrant('d'.repeat(43), fp('d'));
    writeRevoke('a'.repeat(43));
    await expect.poll(() => sent.length).toBe(5);
    const hosts = (i: number) => (sent[i] as { ledger: SpaceLedger }).ledger.hosts.map((h) => ('userId' in h ? h.userId : h.url));
    expect(hosts(1)).toEqual([owner.userId, 'a'.repeat(43)]);
    expect(hosts(3)).toEqual([owner.userId, 'a'.repeat(43), 'b'.repeat(43), 'c'.repeat(43)]);
    expect(hosts(4)).toEqual([owner.userId, 'b'.repeat(43), 'c'.repeat(43)]);
  });

  it('signs a promotion that moves a granted host to rank 0, and sends nothing for one already there', async () => {
    const box = { userId: 'a'.repeat(43), fp: 'a'.repeat(43) };
    const me = { userId: owner.userId, fp: 'o'.repeat(43) };
    setup({});
    await syncLedger('s1', await signed(owner, 1, { hosts: [me, box] }));
    writePrimary(box.userId);
    await expect.poll(() => sent.length).toBe(1);
    expect((sent[0] as { ledger: SpaceLedger }).ledger.hosts).toEqual([box, me]);
    expect(readSpace('s1')?.ledger?.hosts).toEqual([box, me]);
    writePrimary(box.userId);
    writePrimary('z'.repeat(43));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toHaveLength(1);
  });

  it('refuses a grant under a fingerprint the ledger already lists', async () => {
    const ownFp = 'o'.repeat(43);
    setup({});
    writeSettings({ hostTls: { cert: 'c', key: 'k', fp: ownFp } });
    await syncLedger('s1', null);
    await expect.poll(() => sent.length).toBe(1);
    // A member's offer names the fingerprint every address of the owner's own PC carries.
    writeGrant('m'.repeat(43), ownFp);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sent).toHaveLength(1);
  });

  it("signs the owner's unban and Space switch as ledger writes", async () => {
    const { setSpaceSwitch, unbanUser } = await import('./spaces');
    setup({});
    await syncLedger('s1', await signed(owner, 1, { bans: [BAN] }));
    unbanUser('bad');
    setSpaceSwitch('locked', true);
    await expect.poll(() => sent.length).toBe(2);
    expect((sent[0] as { ledger: SpaceLedger }).ledger.bans).toEqual([]);
    expect((sent[1] as { ledger: SpaceLedger }).ledger).toMatchObject({ bans: [], switches: { locked: true } });
  });

  it("drops the target's host grant with a ban", async () => {
    const grant = { userId: 'bad', fp: 'A'.repeat(43) };
    setup({});
    await syncLedger('s1', await signed(owner, 1, { hosts: [grant, { url: 'wss://h.example' }] }));
    writeBan('bad');
    await expect.poll(() => sent.length).toBe(1);
    expect((sent[0] as { ledger: SpaceLedger }).ledger).toMatchObject({ bans: [{ userId: 'bad', nameBox: '' }], hosts: [{ url: 'wss://h.example' }] });
  });
});
