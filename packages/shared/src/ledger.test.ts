import { describe, expect, it } from 'vitest';
import { MAX_SPACE_HOSTS, ledgerAbove, ledgerGrants, ledgerStatement, sanitizeLedger, type SpaceLedger } from './ledger';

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

describe('ledgerAbove', () => {
  it('orders by generation, then revision', () => {
    expect(ledgerAbove({ gen: 2, rev: 8 }, LEDGER)).toBe(true);
    expect(ledgerAbove({ gen: 3, rev: 0 }, LEDGER)).toBe(true);
    expect(ledgerAbove({ gen: 2, rev: 7 }, LEDGER)).toBe(false);
    expect(ledgerAbove({ gen: 1, rev: 99 }, LEDGER)).toBe(false);
    expect(ledgerAbove(LEDGER, null)).toBe(true);
  });
});
