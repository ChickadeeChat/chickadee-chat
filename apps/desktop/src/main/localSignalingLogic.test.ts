import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCAL_SIGNALING_PORT,
  PORT_SCAN_ATTEMPTS,
  bindCandidates,
  buildLocalSignalingUrl,
  hostUrls,
  isUsablePort,
  pickLanAddresses,
  portCandidates,
  reachOf,
  type NetworkInterfaceLike,
} from './localSignalingLogic';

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

describe('buildLocalSignalingUrl', () => {
  it('builds a ws:// URL peers can paste as a backup server', () => {
    expect(buildLocalSignalingUrl('192.168.1.50', 8080)).toBe('ws://192.168.1.50:8080');
  });
});

describe('hostUrls', () => {
  const lan = ['192.168.1.5', '10.0.0.2'];

  it('puts the public address first with the outside port, then the LAN with the bound one', () => {
    expect(hostUrls(lan, 28_080, { mapped: true, externalPort: 28_081, address: '203.0.113.7' })).toEqual([
      'ws://203.0.113.7:28081',
      'ws://192.168.1.5:28080',
    ]);
  });

  it('has no public entry without an address or a mapping', () => {
    const only = ['ws://192.168.1.5:28080'];
    expect(hostUrls(lan, 28_080, { mapped: true, externalPort: 28_080, address: null })).toEqual(only);
    expect(hostUrls(lan, 28_080, { mapped: false })).toEqual(only);
    expect(hostUrls(lan, 28_080, null)).toEqual(only);
  });

  const twoLan = ['192.168.1.5', '172.25.0.1'];
  const mapped = { mapped: true, externalPort: 28_081, address: '203.0.113.7' } as const;

  it('keeps only the preferred LAN address when it is present, else the first-ranked', () => {
    expect(hostUrls(twoLan, 28_080, null, null, '172.25.0.1')).toEqual(['ws://172.25.0.1:28080']);
    expect(hostUrls(twoLan, 28_080, null, null, '10.9.9.9')).toEqual(['ws://192.168.1.5:28080']);
    expect(hostUrls(twoLan, 28_080, null, null, null)).toEqual(['ws://192.168.1.5:28080']);
  });

  it('has no LAN entry when there is no LAN address', () => {
    expect(hostUrls([], 28_080, mapped, null, '192.168.1.5')).toEqual(['ws://203.0.113.7:28081']);
  });

  it('leads with the own address in place of the detected public one, mapped or not', () => {
    expect(hostUrls(twoLan, 28_080, mapped, 'ws://home.example.com:28081')).toEqual(['ws://home.example.com:28081', 'ws://192.168.1.5:28080']);
    expect(hostUrls(twoLan, 28_080, null, 'ws://home.example.com:28080')).toEqual(['ws://home.example.com:28080', 'ws://192.168.1.5:28080']);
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
