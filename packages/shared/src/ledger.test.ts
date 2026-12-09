import { describe, expect, it } from 'vitest';
import { MAX_SPACE_HOSTS, backupListWriter, grantHost, isPrimaryHost, ledgerAbove, ledgerGrants, ledgerStatement, promoteHost, sanitizeLedger, servesSpace, type SpaceLedger } from './ledger';
import type { SpaceInfo } from './settings';

const SIG = 's'.repeat(86);
const HOST = { userId: 'u'.repeat(43), fp: 'f'.repeat(43) };
const LEDGER: SpaceLedger = {
  gen: 2,
  rev: 7,
  hosts: [HOST, { url: 'wss://backup.example.com' }],
  bans: [{ userId: 'user-eve', nameBox: '' }],
  switches: { locked: true, spaceChatOff: false },
  sig: SIG,
};

describe('sanitizeLedger', () => {
  it('keeps a ledger in shape', () => {
    expect(sanitizeLedger(LEDGER)).toStrictEqual(LEDGER);
  });

  it('refuses one without a usable generation, revision or signature', () => {
    expect(sanitizeLedger({ ...LEDGER, gen: -1 })).toBeNull();
    expect(sanitizeLedger({ ...LEDGER, rev: 1.5 })).toBeNull();
    expect(sanitizeLedger({ ...LEDGER, sig: 'short' })).toBeNull();
    expect(sanitizeLedger('ledger')).toBeNull();
  });

  it('drops a host it cannot use and cuts the list to MAX_SPACE_HOSTS', () => {
    const hosts = [{ userId: 'not-a-key', fp: 'f'.repeat(43) }, { url: 'http://web.example.com' }, ...Array.from({ length: MAX_SPACE_HOSTS }, () => HOST)];
    expect(sanitizeLedger({ ...LEDGER, hosts })!.hosts).toStrictEqual([HOST, HOST]);
  });
});

describe('ledgerStatement', () => {
  it('signs the same bytes whatever order the fields arrived in', () => {
    const shuffled = { sig: SIG, switches: { spaceChatOff: false, locked: true }, bans: LEDGER.bans, hosts: [{ fp: HOST.fp, userId: HOST.userId }, { url: 'wss://backup.example.com' }], rev: 7, gen: 2 };
    expect(ledgerStatement('friday', sanitizeLedger(shuffled)!)).toBe(ledgerStatement('friday', LEDGER));
  });

  it('names the Space, so a ledger cannot be replayed into another', () => {
    expect(ledgerStatement('friday', LEDGER)).not.toBe(ledgerStatement('saturday', LEDGER));
  });
});

describe('ledgerGrants', () => {
  it('grants a host only by both its identity and its certificate', () => {
    expect(ledgerGrants(LEDGER, HOST.userId, HOST.fp)).toBe(true);
    expect(ledgerGrants(LEDGER, HOST.userId, 'g'.repeat(43))).toBe(false);
    expect(ledgerGrants(LEDGER, 'v'.repeat(43), HOST.fp)).toBe(false);
    expect(ledgerGrants(undefined, HOST.userId, HOST.fp)).toBe(false);
  });
});

describe('servesSpace', () => {
  it('serves a hosted Space, and a backed-up one only once the ledger grants this PC', () => {
    expect(servesSpace({ hosted: true }, HOST.userId, HOST.fp)).toBe(true);
    expect(servesSpace({ backupHost: true, ledger: LEDGER }, HOST.userId, HOST.fp)).toBe(true);
    expect(servesSpace({ backupHost: true, ledger: { ...LEDGER, hosts: [] } }, HOST.userId, HOST.fp)).toBe(false);
    expect(servesSpace({ ledger: LEDGER }, HOST.userId, HOST.fp)).toBe(false);
  });
});

describe('backupListWriter', () => {
  const one = { ...LEDGER, hosts: [HOST] };
  it.each<[string, Pick<SpaceInfo, 'hosted' | 'ledger'>, string]>([
    ['no ledger, not hosted', {}, 'owner'],
    ['hosted', { hosted: true }, 'here'],
    ['hosted, ledger lists no host', { hosted: true, ledger: { ...LEDGER, hosts: [] } }, 'here'],
    ['hosted, ledger lists a host', { hosted: true, ledger: one }, 'hosts'],
    ['not hosted, ledger lists a host', { ledger: one }, 'hosts'],
  ])('%s', (_name, space, writer) => {
    expect(backupListWriter(space)).toBe(writer);
  });
});

describe('isPrimaryHost', () => {
  const other = { userId: 'w'.repeat(43), fp: 'h'.repeat(43) };
  it('is rank 0 of the ledger, both identity and certificate', () => {
    expect(isPrimaryHost(LEDGER, false, HOST.userId, HOST.fp)).toBe(true);
    expect(isPrimaryHost(LEDGER, true, HOST.userId, 'g'.repeat(43))).toBe(false);
  });

  it('is not rank 1, even for the PC that hosts the Space', () => {
    expect(isPrimaryHost({ ...LEDGER, hosts: [other, HOST] }, true, HOST.userId, HOST.fp)).toBe(false);
  });

  it('falls back to hosted while the ledger lists no host', () => {
    expect(isPrimaryHost(undefined, true, HOST.userId, HOST.fp)).toBe(true);
    expect(isPrimaryHost({ ...LEDGER, hosts: [] }, false, HOST.userId, HOST.fp)).toBe(false);
  });
});

describe('promoteHost', () => {
  const a = { userId: 'a'.repeat(43), fp: 'a'.repeat(43) };
  const b = { userId: 'b'.repeat(43), fp: 'b'.repeat(43) };
  const c = { userId: 'c'.repeat(43), fp: 'c'.repeat(43) };
  const url = { url: 'wss://backup.example.com' };

  it('puts that member first and keeps the rest in order', () => {
    expect(promoteHost([a, url, b, c], b.userId)).toStrictEqual([b, a, url, c]);
  });

  it('is null when the member is absent or already first', () => {
    expect(promoteHost([a, b], c.userId)).toBeNull();
    expect(promoteHost([a, b], a.userId)).toBeNull();
  });

  it('never matches a url host', () => {
    expect(promoteHost([a, url], 'wss://backup.example.com')).toBeNull();
  });
});

describe('grantHost', () => {
  const own = { userId: 'o'.repeat(43), fp: 'o'.repeat(43) };
  const a = { userId: 'a'.repeat(43), fp: 'a'.repeat(43) };
  const b = { userId: 'b'.repeat(43), fp: 'b'.repeat(43) };
  const url = { url: 'wss://backup.example.com' };

  it("puts the owner's own host first on the first grant, and appends after it once listed", () => {
    expect(grantHost([], own, a)).toStrictEqual([own, a]);
    expect(grantHost([b, own], own, a)).toStrictEqual([b, own, a]);
  });

  it("is taken for a listed member or a listed certificate, the owner's own included", () => {
    expect(grantHost([own, a], own, { ...a, fp: 'n'.repeat(43) })).toBe('taken');
    expect(grantHost([own, a], own, { ...b, fp: a.fp })).toBe('taken');
    expect(grantHost([], own, { ...b, fp: own.fp })).toBe('taken');
    expect(grantHost([own], own, { ...own, fp: 'n'.repeat(43) })).toBe('taken');
  });

  it("is full at MAX_SPACE_HOSTS, counting the owner's own host and url hosts", () => {
    const others = Array.from({ length: MAX_SPACE_HOSTS - 2 }, (_, i) => ({ userId: `${i}`.repeat(43), fp: `${i}`.repeat(43) }));
    expect(grantHost([url, ...others], own, a)).toBe('full');
    expect(grantHost(others, own, a)).toStrictEqual([own, ...others, a]);
  });

  it('checks taken before full', () => {
    const others = Array.from({ length: MAX_SPACE_HOSTS - 1 }, (_, i) => ({ userId: `${i}`.repeat(43), fp: `${i}`.repeat(43) }));
    expect(grantHost([own, ...others], own, others[0]!)).toBe('taken');
  });
});

describe('ledgerAbove', () => {
  it('orders by generation, then revision', () => {
    expect(ledgerAbove({ gen: 2, rev: 8 }, LEDGER)).toBe(true);
    expect(ledgerAbove({ gen: 3, rev: 0 }, LEDGER)).toBe(true);
    expect(ledgerAbove({ gen: 2, rev: 7 }, LEDGER)).toBe(false);
    expect(ledgerAbove({ gen: 1, rev: 99 }, LEDGER)).toBe(false);
    expect(ledgerAbove(LEDGER, null)).toBe(true);
  });
});
