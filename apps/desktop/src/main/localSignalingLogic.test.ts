import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCAL_SIGNALING_PORT,
  PORT_SCAN_ATTEMPTS,
  bindCandidates,
  higherHostAddresses,
  hostStatusLine,
  hostUrls,
  isOutsideAddress,
  isUsablePort,
  pickGlobalIpv6,
  pickLanAddresses,
  portCandidates,
  publishTargets,
  reachOf,
  type NetworkInterfaceLike,
} from './localSignalingLogic';
import type { LocalSignalingStatus } from '../ipc/channels';

function iface(
  address: string,
  overrides: Partial<NetworkInterfaceLike> = {},
): NetworkInterfaceLike {
  return { address, family: 'IPv4', internal: false, ...overrides };
}

describe('isUsablePort', () => {
  it('accepts a real TCP port', () => {
    expect(isUsablePort(8080)).toBe(true);
    expect(isUsablePort(1)).toBe(true);
    expect(isUsablePort(65_535)).toBe(true);
  });

  it('rejects out-of-range, fractional and non-numeric values', () => {
    expect(isUsablePort(0)).toBe(false);
    expect(isUsablePort(-1)).toBe(false);
    expect(isUsablePort(65_536)).toBe(false);
    expect(isUsablePort(8080.5)).toBe(false);
    expect(isUsablePort('8080')).toBe(false);
    expect(isUsablePort(undefined)).toBe(false);
    expect(isUsablePort(Number.NaN)).toBe(false);
  });
});

describe('portCandidates', () => {
  it('walks upward from the requested port', () => {
    expect(portCandidates(8080).slice(0, 3)).toEqual([8080, 8081, 8082]);
    expect(portCandidates(8080)).toHaveLength(PORT_SCAN_ATTEMPTS);
  });

  it('falls back to the default for an unusable request', () => {
    expect(portCandidates(0)[0]).toBe(DEFAULT_LOCAL_SIGNALING_PORT);
    expect(portCandidates(-5)[0]).toBe(DEFAULT_LOCAL_SIGNALING_PORT);
  });

  it('stops at the top of the port range instead of emitting invalid ports', () => {
    const candidates = portCandidates(65_530);
    expect(candidates).toEqual([65_530, 65_531, 65_532, 65_533, 65_534, 65_535]);
    expect(candidates.every(isUsablePort)).toBe(true);
  });
});

describe('bindCandidates', () => {
  it('tries a saved port alone', () => {
    expect(bindCandidates(30_000)).toEqual([30_000]);
  });

  it('scans upward from the default while no port is chosen', () => {
    expect(bindCandidates(0)).toEqual(portCandidates(DEFAULT_LOCAL_SIGNALING_PORT));
    expect(bindCandidates(0)[0]).toBe(28_080);
  });
});

describe('pickLanAddresses', () => {
  it('returns an address another machine could actually reach', () => {
    expect(pickLanAddresses({ 'Wi-Fi': [iface('192.168.1.50')] })).toEqual(['192.168.1.50']);
  });

  it('excludes loopback, which always works locally and is never the right answer here', () => {
    expect(
      pickLanAddresses({
        Loopback: [iface('127.0.0.1', { internal: true })],
        'Wi-Fi': [iface('192.168.1.50')],
      }),
    ).toEqual(['192.168.1.50']);
  });

  it('excludes IPv6', () => {
    expect(
      pickLanAddresses({
        'Wi-Fi': [iface('fe80::1', { family: 'IPv6' }), iface('192.168.1.50')],
      }),
    ).toEqual(['192.168.1.50']);
  });

  it("accepts Node's older numeric family value", () => {
    expect(pickLanAddresses({ 'Wi-Fi': [iface('192.168.1.50', { family: 4 })] })).toEqual([
      '192.168.1.50',
    ]);
  });

  it('ranks home-router ranges above other addresses', () => {
    const result = pickLanAddresses({
      Public: [iface('203.0.113.7')],
      Hyper: [iface('172.20.1.1')],
      WSL: [iface('10.0.0.5')],
      'Wi-Fi': [iface('192.168.1.50')],
    });
    expect(result).toEqual(['192.168.1.50', '10.0.0.5', '172.20.1.1', '203.0.113.7']);
  });

  it('ranks a link-local address last, since it means DHCP failed', () => {
    const result = pickLanAddresses({
      Broken: [iface('169.254.10.20')],
      Public: [iface('203.0.113.7')],
    });
    expect(result).toEqual(['203.0.113.7', '169.254.10.20']);
  });

  it('does not treat 172.15 or 172.32 as private, which are outside the reserved block', () => {
    const result = pickLanAddresses({
      A: [iface('172.15.0.1')],
      B: [iface('172.16.0.1')],
      C: [iface('172.32.0.1')],
    });
    expect(result[0]).toBe('172.16.0.1');
  });

  it('handles an empty or undefined-valued interface map', () => {
    expect(pickLanAddresses({})).toEqual([]);
    expect(pickLanAddresses({ Down: undefined })).toEqual([]);
    expect(pickLanAddresses({ Down: [] })).toEqual([]);
  });

  it('is deterministic for equally-ranked addresses', () => {
    const map = { B: [iface('192.168.1.60')], A: [iface('192.168.1.50')] };
    expect(pickLanAddresses(map)).toEqual(['192.168.1.50', '192.168.1.60']);
  });
});

describe('pickGlobalIpv6', () => {
  const v6 = (address: string, cidr: string | null, overrides: Partial<NetworkInterfaceLike> = {}) =>
    iface(address, { family: 'IPv6', cidr, ...overrides });
  const pick = (interfaces: Record<string, NetworkInterfaceLike[]>, route: string | null) => pickGlobalIpv6(interfaces, route)?.address ?? null;

  it('takes the stable global address, not the /128 temporary one, ULA or link-local', () => {
    const interfaces = {
      Ethernet: [
        iface('192.168.2.5'),
        v6('fe80::1', 'fe80::1/64'),
        v6('fd12::5', 'fd12::5/64'),
        v6('2001:db8::99', '2001:db8::99/128'),
        v6('2001:db8::5', '2001:db8::5/64'),
      ],
    };
    expect(pick(interfaces, '192.168.2.5')).toBe('2001:db8::5');
  });

  it('accepts a 3xxx address and the numeric family, and skips internal and non-IPv6 entries', () => {
    expect(pick({ A: [v6('3ffe::1', '3ffe::1/64', { family: 6 })] }, null)).toBe('3ffe::1');
    expect(pick({ A: [v6('2001:db8::1', '2001:db8::1/64', { internal: true }), iface('2.2.2.2')] }, null)).toBeNull();
  });

  it('prefers the interface of the route address, else the first by address', () => {
    const interfaces = {
      Other: [v6('2001:db8::1', '2001:db8::1/64')],
      Ethernet: [iface('192.168.2.5'), v6('2001:db8::9', '2001:db8::9/64')],
    };
    expect(pick(interfaces, '192.168.2.5')).toBe('2001:db8::9');
    expect(pick(interfaces, null)).toBe('2001:db8::1');
    expect(pick(interfaces, '10.9.9.9')).toBe('2001:db8::1');
  });

  it('is null with no candidate, and an entry without a cidr still counts', () => {
    expect(pick({}, null)).toBeNull();
    expect(pick({ A: [v6('fd00::1', 'fd00::1/64')] }, null)).toBeNull();
    expect(pick({ A: [v6('2001:db8::1', null)] }, null)).toBe('2001:db8::1');
  });

  it('carries the scope id of the link-local entry on the same interface, 0 without one', () => {
    const interfaces = {
      Other: [v6('fe80::2', 'fe80::2/64', { scopeid: 4 })],
      Ethernet: [v6('fe80::1', 'fe80::1/64', { scopeid: 10 }), v6('2001:db8::5', '2001:db8::5/64', { scopeid: 0 })],
    };
    expect(pickGlobalIpv6(interfaces, null)).toEqual({ address: '2001:db8::5', scopeId: 10 });
    expect(pickGlobalIpv6({ A: [v6('2001:db8::5', '2001:db8::5/64')] }, null)).toEqual({ address: '2001:db8::5', scopeId: 0 });
  });
});

describe('hostUrls', () => {
  const lan = ['192.168.1.5', '10.0.0.2'];
  const twoLan = ['192.168.1.5', '172.25.0.1'];
  const mapped = { mapped: true, externalPort: 28_081, address: '203.0.113.7' } as const;
  const FP = 'F'.repeat(43);
  const parts = { port: 28_080, mapping: null, own: null, preferredLan: null, ipv6: null, fp: FP };
  /** As members dial it: `wss:` naming the certificate's fingerprint. */
  const wss = (hostPort: string): string => `wss://${hostPort}/?fp=${FP}`;

  it('puts the public address first with the outside port, then the LAN with the bound one', () => {
    expect(hostUrls({ ...parts, lan, mapping: mapped })).toEqual([wss('203.0.113.7:28081'), wss('192.168.1.5:28080')]);
  });

  it('has no public entry without an address or a mapping', () => {
    const only = [wss('192.168.1.5:28080')];
    expect(hostUrls({ ...parts, lan, mapping: { mapped: true, externalPort: 28_080, address: null } })).toEqual(only);
    expect(hostUrls({ ...parts, lan, mapping: { mapped: false } })).toEqual(only);
    expect(hostUrls({ ...parts, lan })).toEqual(only);
  });

  it('keeps only the preferred LAN address when it is present, else the first-ranked', () => {
    expect(hostUrls({ ...parts, lan: twoLan, preferredLan: '172.25.0.1' })).toEqual([wss('172.25.0.1:28080')]);
    expect(hostUrls({ ...parts, lan: twoLan, preferredLan: '10.9.9.9' })).toEqual([wss('192.168.1.5:28080')]);
    expect(hostUrls({ ...parts, lan: twoLan })).toEqual([wss('192.168.1.5:28080')]);
  });

  it('has no LAN entry when there is no LAN address', () => {
    expect(hostUrls({ ...parts, lan: [], mapping: mapped, preferredLan: '192.168.1.5' })).toEqual([wss('203.0.113.7:28081')]);
  });

  it('leads with the own address in place of the detected public one, mapped or not', () => {
    expect(hostUrls({ ...parts, lan: twoLan, mapping: mapped, own: 'ws://home.example.com:28081' })).toEqual([wss('home.example.com:28081'), wss('192.168.1.5:28080')]);
    expect(hostUrls({ ...parts, lan: twoLan, own: 'ws://home.example.com:28080' })).toEqual([wss('home.example.com:28080'), wss('192.168.1.5:28080')]);
  });

  it('puts the IPv6 address, bracketed, with the bound port between the public and the LAN entry', () => {
    expect(hostUrls({ ...parts, lan, mapping: mapped, ipv6: '2001:db8::5' })).toEqual([
      wss('203.0.113.7:28081'),
      wss('[2001:db8::5]:28080'),
      wss('192.168.1.5:28080'),
    ]);
    expect(hostUrls({ ...parts, lan: [], ipv6: '2001:db8::5' })).toEqual([wss('[2001:db8::5]:28080')]);
  });
});

describe('reachOf', () => {
  const address = { mapped: true, externalPort: 1, address: '203.0.113.7' } as const;
  it('covers every branch', () => {
    expect(reachOf(false, true, address)).toBe('off');
    expect(reachOf(true, false, address)).toBe('off');
    expect(reachOf(true, true, null)).toBe('checking');
    expect(reachOf(true, true, { mapped: false })).toBe('unmapped');
    expect(reachOf(true, true, address)).toBe('internet');
    expect(reachOf(true, true, { mapped: true, externalPort: 1, address: null })).toBe('lan');
  });
});

describe('isOutsideAddress', () => {
  const none = { ipv4: null, ipv6: null };

  it('accepts a public IPv4 address, plain or mapped', () => {
    expect(isOutsideAddress('203.0.113.9', none)).toBe(true);
    expect(isOutsideAddress('::ffff:203.0.113.9', none)).toBe(true);
  });

  it.each(['192.168.2.9', '::ffff:10.0.0.4', '100.64.1.2', '127.0.0.1', '::1', 'fd00::1', 'fe80::1'])('rejects %s', (address) => {
    expect(isOutsideAddress(address, none)).toBe(false);
  });

  it('rejects our own public IPv4 address, which a looping router writes in', () => {
    expect(isOutsideAddress('203.0.113.9', { ipv4: '203.0.113.9', ipv6: null })).toBe(false);
  });

  it('accepts a global IPv6 address outside our /64 only', () => {
    const own = { ipv4: null, ipv6: '2001:db8:1:2::5' };
    expect(isOutsideAddress('2001:db8:1:2:a:b:c:d', own)).toBe(false);
    expect(isOutsideAddress('2001:db8:9:9::1', own)).toBe(true);
    expect(isOutsideAddress('2001:db8:9:9::1', none)).toBe(true);
  });
});

describe('higherHostAddresses', () => {
  const at = (ip: string, fp: string) => `wss://${ip}:28080/?fp=${fp}`;
  const A = 'a'.repeat(43);
  const B = 'b'.repeat(43);
  const C = 'c'.repeat(43);
  const space = (over: object) => ({ id: 's', name: 'S', rooms: [], customSignalingUrl: at('192.168.1.5', A), fallbackSignalingUrls: [at('203.0.113.7', A), at('198.51.100.9', B), at('198.51.100.10', C)], ...over }) as never;
  const ledger = (hosts: { userId: string; fp: string }[]) => ({ gen: 0, rev: 1, hosts, bans: [], switches: {}, sig: 's' });

  it("lists every address of the hosts ranked above this PC's, the primary's first", () => {
    expect(higherHostAddresses(space({}), C)).toEqual([at('192.168.1.5', A), at('203.0.113.7', A), at('198.51.100.9', B)]);
    expect(higherHostAddresses(space({}), A)).toEqual([]);
  });

  it("ranks by the ledger when it lists hosts, and asks every host while the walk does not list this PC", () => {
    const ranked = space({ ledger: ledger([{ userId: 'u1', fp: B }, { userId: 'u0', fp: A }, { userId: 'u2', fp: C }]) });
    expect(higherHostAddresses(ranked, A)).toEqual([at('198.51.100.9', B)]);
    expect(higherHostAddresses(space({}), 'd'.repeat(43))).toHaveLength(4);
  });

  it("ranks this PC by the ledger though the walk lacks its addresses, so it never waits on hosts ranked below it", () => {
    const D = 'd'.repeat(43);
    const ranked = space({ ledger: ledger([{ userId: 'u1', fp: B }, { userId: 'u0', fp: D }, { userId: 'u2', fp: C }]) });
    expect(higherHostAddresses(ranked, D)).toEqual([at('198.51.100.9', B)]);
    expect(higherHostAddresses(ranked, D).some((url) => url.includes('127.0.0.1'))).toBe(false);
  });
});

describe('publishTargets', () => {
  const at = (ip: string, fp: string) => `wss://${ip}:28080/?fp=${fp}`;
  const A = 'a'.repeat(43);
  const B = 'b'.repeat(43);
  const walked = { id: 's', name: 'S', rooms: [], customSignalingUrl: at('198.51.100.1', B), fallbackSignalingUrls: [at('198.51.100.2', A), 'wss://c.example'] };

  it('is its own server while this PC is the Space\'s primary host', () => {
    expect(publishTargets(walked as never, true, A, 'wss://own')).toEqual(['wss://own']);
  });

  it('is the walk in order minus any address naming this PC certificate', () => {
    expect(publishTargets(walked as never, false, A, 'wss://own')).toEqual([at('198.51.100.1', B), 'wss://c.example']);
  });
});

describe('hostStatusLine', () => {
  const status = (over: Partial<LocalSignalingStatus>): LocalSignalingStatus => ({ running: false, port: null, urls: [], error: null, reach: 'off', ipv6: null, ...over });

  it('counts the Spaces while running', () => {
    expect(hostStatusLine(status({ running: true, port: 1 }), 1)).toBe('Hosting 1 Space');
    expect(hostStatusLine(status({ running: true, port: 1 }), 3)).toBe('Hosting 3 Spaces');
  });

  it('says why it is not running, else that there is nothing to host', () => {
    expect(hostStatusLine(status({ error: 'Port 28080 is in use' }), 2)).toBe('Port 28080 is in use');
    expect(hostStatusLine(status({}), 0)).toBe('Nothing to host');
  });
});
