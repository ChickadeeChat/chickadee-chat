import { afterEach, describe, expect, it } from 'vitest';
import { hostAddressStatement, ledgerStatement, parseClientMessage, sanitizeSignalingEndpoints, type ClientMessage, type LedgerHost, type SpaceLedger } from '@chickadee/shared';
import { resetState, spaceFallbacks, spaceOwners } from '../state';
import { publishHostAddresses } from './hosts';
import { TEST_SPACE, deliver, member, testIdentity } from './sessionFakes';

const SPACE = TEST_SPACE;
const owner = testIdentity();
const backup = testIdentity();
const FP_OWNER = 'o'.repeat(43);
const FP_BACKUP = 'b'.repeat(43);
const at = (ip: string, fp: string): string => `wss://${ip}:28080/?fp=${fp}`;

afterEach(() => resetState());

let rev = 0;
function grant(boss: ReturnType<typeof member>, hosts: LedgerHost[]): void {
  const body = { gen: 0, rev: ++rev, hosts, bans: [], switches: {} };
  deliver(boss, { type: 'set-ledger', ledger: { ...body, sig: owner.sign(ledgerStatement(SPACE, body)) } satisfies SpaceLedger });
}

function publish(by: { userId: string; sign: (m: string) => string }, fp: string, raw: string[], seq = Date.now(), signer = by): boolean {
  const urls = sanitizeSignalingEndpoints(raw);
  const msg = parseClientMessage(JSON.stringify({ type: 'host-addresses', spaceId: SPACE, userId: by.userId, fp, seq, urls, sig: signer.sign(hostAddressStatement(SPACE, fp, seq, urls)) }));
  return publishHostAddresses(msg as Extract<ClientMessage, { type: 'host-addresses' }>);
}

function owned() {
  spaceOwners.set(SPACE, owner.userId);
  const boss = member('boss', null, SPACE, owner.userId);
  const guest = member('guest', null);
  grant(boss, [{ userId: owner.userId, fp: FP_OWNER }, { userId: backup.userId, fp: FP_BACKUP }]);
  return { boss, guest };
}

describe('host-addresses', () => {
  it("composes the backup list from each granted host's own addresses, in rank order", () => {
    const { guest } = owned();
    expect(publish(backup, FP_BACKUP, [at('198.51.100.9', FP_BACKUP), at('192.168.2.9', FP_BACKUP)])).toBe(true);
    expect(publish(owner, FP_OWNER, [at('203.0.113.7', FP_OWNER)])).toBe(true);
    const list = [at('203.0.113.7', FP_OWNER), at('198.51.100.9', FP_BACKUP), at('192.168.2.9', FP_BACKUP)].map((u) => sanitizeSignalingEndpoints([u])[0]);
    expect(spaceFallbacks.get(SPACE)).toEqual(list);
    expect(guest.fake.of('space-fallbacks-state').at(-1)?.urls).toEqual(list);
  });

  it('refuses what the grant, the signature or the shape does not cover', () => {
    owned();
    const stranger = testIdentity();
    expect(publish(stranger, FP_BACKUP, [at('198.51.100.9', FP_BACKUP)])).toBe(false);
    expect(publish(backup, FP_OWNER, [at('198.51.100.9', FP_OWNER)])).toBe(false);
    expect(publish(backup, FP_BACKUP, [at('198.51.100.9', FP_OWNER)])).toBe(false);
    expect(publish(backup, FP_BACKUP, [at('127.0.0.1', FP_BACKUP)])).toBe(false);
    expect(publish(backup, FP_BACKUP, ['1', '2', '3', '4'].map((n) => at(`198.51.100.${n}`, FP_BACKUP)))).toBe(false);
    expect(publish(backup, FP_BACKUP, [at('198.51.100.9', FP_BACKUP)], Date.now(), stranger)).toBe(false);
    expect(publish(backup, FP_BACKUP, [at('198.51.100.9', FP_BACKUP)], 100)).toBe(true);
    expect(publish(backup, FP_BACKUP, [at('198.51.100.10', FP_BACKUP)], 100)).toBe(false);
  });

  it('refuses a certificate the ledger grants to two members', () => {
    const { boss } = owned();
    grant(boss, [{ userId: owner.userId, fp: FP_OWNER }, { userId: backup.userId, fp: FP_OWNER }]);
    expect(publish(backup, FP_OWNER, [at('198.51.100.9', FP_OWNER)])).toBe(false);
  });

  it("drops a host's addresses when the owner removes its grant", () => {
    const { boss } = owned();
    publish(owner, FP_OWNER, [at('203.0.113.7', FP_OWNER)]);
    publish(backup, FP_BACKUP, [at('198.51.100.9', FP_BACKUP)]);
    grant(boss, [{ userId: owner.userId, fp: FP_OWNER }]);
    expect(spaceFallbacks.get(SPACE)).toEqual(sanitizeSignalingEndpoints([at('203.0.113.7', FP_OWNER)]));
  });

  it("refuses the owner's typed backup list while hosts hold the list", () => {
    const { boss } = owned();
    publish(owner, FP_OWNER, [at('203.0.113.7', FP_OWNER)]);
    deliver(boss, { type: 'set-space-fallbacks', urls: ['wss://elsewhere.example.com'] });
    expect(spaceFallbacks.get(SPACE)).toEqual(sanitizeSignalingEndpoints([at('203.0.113.7', FP_OWNER)]));
  });
});
