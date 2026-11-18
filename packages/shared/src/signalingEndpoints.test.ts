import { describe, expect, it } from 'vitest';
import {
  endpointHost,
  endpointLabel,
  fingerprintOf,
  hostRanks,
  isLoopbackEndpoint,
  isPrivateNetworkEndpoint,
  MAX_SIGNALING_URL_LEN,
  normalizeEndpoint,
  ownAddressUrl,
  parseEndpointList,
  resolveEndpoints,
  signalingUrlError,
  withFingerprint,
  withoutFingerprint,
} from './signalingEndpoints';

describe('isPrivateNetworkEndpoint', () => {
  it('is true at both edges of each private range', () => {
    for (const host of ['10.0.0.0', '10.255.255.255', '172.16.0.0', '172.31.255.255', '192.168.0.0', '192.168.255.255', '169.254.0.1', '169.254.255.255']) {
      expect(isPrivateNetworkEndpoint(`ws://${host}:1`)).toBe(true);
    }
  });

  it('is false just outside them', () => {
    for (const host of ['172.15.255.255', '172.32.0.0', '192.167.255.255', '192.169.0.0', '11.0.0.0', '9.255.255.255', '169.253.0.1', '169.255.0.1']) {
      expect(isPrivateNetworkEndpoint(`ws://${host}:1`)).toBe(false);
    }
  });

  it('is false for loopback, names and public addresses, true for private IPv6', () => {
    expect(isPrivateNetworkEndpoint('ws://127.0.0.1:1')).toBe(false);
    expect(isPrivateNetworkEndpoint('wss://192.168.example.com')).toBe(false);
    expect(isPrivateNetworkEndpoint('ws://203.0.113.7:1')).toBe(false);
    expect(isPrivateNetworkEndpoint('ws://[fd00::1]:1')).toBe(true);
    expect(isPrivateNetworkEndpoint('ws://[fc00::1]:1')).toBe(true);
    expect(isPrivateNetworkEndpoint('ws://[fe80::1]:1')).toBe(true);
    expect(isPrivateNetworkEndpoint('ws://[2001:db8::1]:1')).toBe(false);
    expect(isPrivateNetworkEndpoint('ws://[::1]:1')).toBe(false);
    expect(isPrivateNetworkEndpoint('not a url')).toBe(false);
  });
});

describe('ownAddressUrl', () => {
  it('is null for nothing and for what normalizeEndpoint refuses', () => {
    expect(ownAddressUrl('', 28_080)).toBeNull();
    expect(ownAddressUrl('  ', 28_080)).toBeNull();
    expect(ownAddressUrl('junk with spaces', 28_080)).toBeNull();
    expect(ownAddressUrl('https://home.example.com', 28_080)).toBeNull();
  });

  it('gives a bare name the port, and keeps a port or scheme that was typed', () => {
    expect(ownAddressUrl('home.example.com', 28_080)).toBe('ws://home.example.com:28080');
    expect(ownAddressUrl('home.example.com:1234', 28_080)).toBe('ws://home.example.com:1234');
    expect(ownAddressUrl('wss://home.example.com', 28_080)).toBe('wss://home.example.com');
    expect(ownAddressUrl('ws://203.0.113.7:9', 28_080)).toBe('ws://203.0.113.7:9');
  });
});

describe('signalingUrlError', () => {
  it('passes empty (the default server) and usable addresses', () => {
    for (const ok of ['', '  ', 'ws://a:1', '192.168.1.50:8080']) expect(signalingUrlError(ok)).toBeNull();
  });

  it('explains a refused address', () => {
    expect(signalingUrlError('http://x')).toBe('Enter a WebSocket address, e.g. ws://192.168.1.50:8080 or wss://example.com');
  });
});

describe('normalizeEndpoint', () => {
  it('accepts ws and wss URLs', () => {
    expect(normalizeEndpoint('ws://localhost:8080')).toBe('ws://localhost:8080');
    expect(normalizeEndpoint('wss://example.com')).toBe('wss://example.com');
  });

  it('hands on no fragment, which the WebSocket constructor throws on', () => {
    expect(normalizeEndpoint('wss://example.com/#x') ?? '').not.toContain('#');
    expect(normalizeEndpoint(`wss://203.0.113.7:8080/?fp=${'A'.repeat(43)}#x`) ?? '').not.toContain('#');
  });

  it('fills in ws:// for a bare host:port, the natural thing to type for a LAN server', () => {
    expect(normalizeEndpoint('192.168.1.50:8080')).toBe('ws://192.168.1.50:8080');
    expect(normalizeEndpoint('localhost:8080')).toBe('ws://localhost:8080');
  });

  it('rejects non-WebSocket schemes', () => {
    expect(normalizeEndpoint('http://example.com')).toBeNull();
    expect(normalizeEndpoint('https://example.com')).toBeNull();
    expect(normalizeEndpoint('file:///etc/passwd')).toBeNull();
    expect(normalizeEndpoint('javascript:alert(1)')).toBeNull();
  });

  it('rejects empty, whitespace and unparseable input', () => {
    expect(normalizeEndpoint('')).toBeNull();
    expect(normalizeEndpoint('   ')).toBeNull();
    expect(normalizeEndpoint('ws://')).toBeNull();
    expect(normalizeEndpoint('://nope')).toBeNull();
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeEndpoint('  ws://example.com:8080  ')).toBe('ws://example.com:8080');
  });

  it('canonicalizes scheme/host case and a lone trailing slash so dedupe works', () => {
    expect(normalizeEndpoint('WS://Example.COM:8080/')).toBe('ws://example.com:8080');
    expect(normalizeEndpoint('ws://example.com:8080')).toBe('ws://example.com:8080');
  });

  it('keeps a real path, which is a distinct endpoint', () => {
    expect(normalizeEndpoint('wss://example.com/signal')).toBe('wss://example.com/signal');
  });
});

describe('isLoopbackEndpoint', () => {
  it('names the addresses that reach whichever PC dials them', () => {
    for (const url of ['ws://localhost:8080', 'ws://127.0.0.1:8080', 'ws://127.5.0.1', 'ws://[::1]:8080']) expect(isLoopbackEndpoint(url), url).toBe(true);
    for (const url of ['ws://192.168.1.5:8080', 'wss://example.com', 'not a url']) expect(isLoopbackEndpoint(url), url).toBe(false);
  });
});

describe('parseEndpointList', () => {
  it('splits, normalizes and preserves order', () => {
    expect(parseEndpointList('ws://a:1, wss://b.example.com ,c.example.com:3')).toEqual([
      'ws://a:1',
      'wss://b.example.com',
      'ws://c.example.com:3',
    ]);
  });

  it('drops unusable entries without discarding the rest', () => {
    expect(parseEndpointList('ws://a:1,http://bad,,wss://b:2')).toEqual(['ws://a:1', 'wss://b:2']);
  });

  it('collapses duplicates that differ only in canonical form', () => {
    expect(parseEndpointList('ws://a:1,WS://A:1/')).toEqual(['ws://a:1']);
  });

  it('returns an empty list for undefined or empty input', () => {
    expect(parseEndpointList(undefined)).toEqual([]);
    expect(parseEndpointList('')).toEqual([]);
  });

  it('with explicitScheme keeps only ws:// and wss:// entries, never filling a scheme in', () => {
    expect(parseEndpointList('c.example.com:3,https://x.example,ws://a:1,WSS://b.example.com', { explicitScheme: true })).toEqual(['ws://a:1', 'wss://b.example.com']);
  });

  it('keeps a bracketed IPv6 entry intact between two IPv4 ones', () => {
    const text = 'ws://203.0.113.7:28081,ws://[2001:db8::1]:28080,ws://192.168.1.5:28080';
    expect(parseEndpointList(text, { explicitScheme: true })).toEqual(['ws://203.0.113.7:28081', 'ws://[2001:db8::1]:28080', 'ws://192.168.1.5:28080']);
  });

  it('caps the kept entries at max, not counting dropped or duplicate ones', () => {
    expect(parseEndpointList('http://x,ws://a:1,ws://a:1,ws://b:1,ws://c:1', { max: 2 })).toEqual(['ws://a:1', 'ws://b:1']);
  });

  it('drops an entry over MAX_SIGNALING_URL_LEN before it counts toward max', () => {
    const long = `wss://${'a'.repeat(MAX_SIGNALING_URL_LEN)}.example`;
    expect(parseEndpointList(`ws://a:1,${long},ws://b:1`, { max: 2 })).toEqual(['ws://a:1', 'ws://b:1']);
  });
});

describe('resolveEndpoints', () => {
  it('uses the app default as primary, then fallbacks in order', () => {
    expect(
      resolveEndpoints({ defaultUrl: 'wss://default:2', fallbackUrls: ['ws://fallback:3', 'ws://fallback:4'] }),
    ).toEqual(['wss://default:2', 'ws://fallback:3', 'ws://fallback:4']);
  });

  it("a Space's pinned URL REPLACES the default, so a private deployment never leaks to the public server", () => {
    expect(
      resolveEndpoints({ spaceUrl: 'ws://private:1', defaultUrl: 'wss://public:2' }),
    ).toEqual(['ws://private:1']);
  });

  it('still appends user-configured fallbacks to a pinned Space', () => {
    expect(
      resolveEndpoints({ spaceUrl: 'ws://private:1', defaultUrl: 'wss://public:2', fallbackUrls: ['ws://mine:3'] }),
    ).toEqual(['ws://private:1', 'ws://mine:3']);
  });

  it('falls back to the default when the pinned URL is unusable', () => {
    expect(
      resolveEndpoints({ spaceUrl: 'http://nope', defaultUrl: 'wss://default:2' }),
    ).toEqual(['wss://default:2']);
  });

  it('treats an empty pinned URL as unset', () => {
    expect(resolveEndpoints({ spaceUrl: '', defaultUrl: 'wss://default:2' })).toEqual(['wss://default:2']);
  });

  it('dedupes a fallback that repeats the primary', () => {
    expect(
      resolveEndpoints({ defaultUrl: 'wss://a:1', fallbackUrls: ['wss://a:1/', 'ws://b:2'] }),
    ).toEqual(['wss://a:1', 'ws://b:2']);
  });

  it('drops invalid fallbacks rather than the whole list', () => {
    expect(
      resolveEndpoints({ defaultUrl: 'wss://a:1', fallbackUrls: ['http://bad', 'ws://good:1'] }),
    ).toEqual(['wss://a:1', 'ws://good:1']);
  });

  it('returns an empty list when nothing usable is configured', () => {
    expect(resolveEndpoints({})).toEqual([]);
    expect(resolveEndpoints({ spaceUrl: 'http://nope' })).toEqual([]);
  });

  it('gives a pinned Space no app-level fallbacks, but keeps its own list', () => {
    expect(
      resolveEndpoints({
        spaceUrl: 'ws://private:1',
        defaultUrl: 'wss://public:2',
        fallbackUrls: ['ws://mine:3'],
        defaultFallbackUrls: ['wss://backup:4'],
      }),
    ).toEqual(['ws://private:1', 'ws://mine:3']);
  });

  it('orders an unpinned Space: primary, its own list, then the app list, deduped', () => {
    expect(
      resolveEndpoints({
        defaultUrl: 'wss://public:2',
        fallbackUrls: ['ws://mine:3', 'wss://public:2/'],
        defaultFallbackUrls: ['wss://backup:4', 'ws://mine:3'],
      }),
    ).toEqual(['wss://public:2', 'ws://mine:3', 'wss://backup:4']);
  });
});

describe('endpointLabel', () => {
  it('reduces a URL to its host for status text', () => {
    expect(endpointLabel('wss://chickadee-signaling.onrender.com')).toBe('chickadee-signaling.onrender.com');
    expect(endpointLabel('ws://192.168.1.50:8080')).toBe('192.168.1.50:8080');
  });

  it('passes unparseable input through rather than throwing', () => {
    expect(endpointLabel('not a url')).toBe('not a url');
  });
});

describe('withFingerprint / withoutFingerprint', () => {
  const FP = 'RIbZNwkwNZ6daPDnWj0uMm9u1jiCcWl_ceuLFibvFTw';

  it('turns a hosted address into the wss one members dial, naming the certificate', () => {
    expect(withFingerprint('ws://203.0.113.7:28080', FP)).toBe(`wss://203.0.113.7:28080/?fp=${FP}`);
    expect(withFingerprint('ws://[2001:db8::5]:28080', FP)).toBe(`wss://[2001:db8::5]:28080/?fp=${FP}`);
    expect(withFingerprint('wss://home.example.com:28081/?fp=old', FP)).toBe(`wss://home.example.com:28081/?fp=${FP}`);
  });

  it('keeps the address through every path that stores one: normalized, listed, and under the length cap', () => {
    const url = withFingerprint('ws://203.0.113.7:28080', FP);
    expect(normalizeEndpoint(url)).toBe(url);
    expect(parseEndpointList(`${url},${url}`, { explicitScheme: true })).toEqual([url]);
    expect(url.length).toBeLessThan(MAX_SIGNALING_URL_LEN);
    expect(endpointLabel(url)).toBe('203.0.113.7:28080');
  });

  it('shows a person the address without the fingerprint, and leaves any other address alone', () => {
    expect(withoutFingerprint(withFingerprint('ws://203.0.113.7:28080', FP))).toBe('wss://203.0.113.7:28080');
    expect(withoutFingerprint('wss://signal.example.com')).toBe('wss://signal.example.com');
  });
});

describe('fingerprintOf / endpointHost', () => {
  const FP = 'RIbZNwkwNZ6daPDnWj0uMm9u1jiCcWl_ceuLFibvFTw';

  it("treats every address of one hosted PC as one host, whatever its address", () => {
    const lan = withFingerprint('ws://192.168.2.5:28080', FP);
    const pub = withFingerprint('ws://203.0.113.7:28090', FP);
    expect(fingerprintOf(lan)).toBe(FP);
    expect(endpointHost(lan)).toBe(endpointHost(pub));
    expect(endpointHost(lan)).not.toBe(endpointHost(withFingerprint('ws://192.168.2.5:28080', 'X'.repeat(43))));
  });

  it('counts a fingerprint on a wss address only, since nothing checks one on ws', () => {
    const ws = `ws://203.0.113.7:28080/?fp=${FP}`;
    expect(fingerprintOf(ws)).toBeNull();
    expect(endpointHost(ws)).not.toBe(endpointHost(`wss://203.0.113.7:28080/?fp=${FP}`));
  });

  it("reads a fingerprint of a SHA-256's shape only, as the certificate check does, else the address is a host of its own", () => {
    for (const fp of ['short', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}.`]) {
      const url = `wss://203.0.113.7:28080/?fp=${fp}`;
      expect(fingerprintOf(url), fp).toBeNull();
      expect(endpointHost(url), fp).toBe(normalizeEndpoint(url));
    }
  });

  it('tells any other server by its normalized address', () => {
    expect(fingerprintOf('wss://signal.example.com')).toBeNull();
    expect(endpointHost('WSS://Signal.Example.com/')).toBe(endpointHost('wss://signal.example.com'));
    expect(endpointHost('wss://a.example.com')).not.toBe(endpointHost('wss://b.example.com'));
  });
});

describe('hostRanks', () => {
  const FP = 'RIbZNwkwNZ6daPDnWj0uMm9u1jiCcWl_ceuLFibvFTw';
  const lan = withFingerprint('ws://192.168.2.5:28080', FP);
  const pub = withFingerprint('ws://203.0.113.7:28090', FP);
  const cloud = 'wss://signal.example.com';
  const other = 'wss://other.example.com';

  it("groups one fingerprint's addresses into one host, in walk order", () => {
    expect(hostRanks([lan, cloud, pub])).toEqual([[lan, pub], [cloud]]);
  });

  it("leads with the pin's host when the ledger lists none", () => {
    expect(hostRanks([cloud, lan, other, pub])).toEqual([[cloud], [lan, pub], [other]]);
  });

  it("follows the ledger's order, then leaves an unlisted host after", () => {
    const ledger = [{ url: other }, { userId: 'u', fp: FP }];
    expect(hostRanks([cloud, lan, other, pub], ledger)).toEqual([[other], [lan, pub], [cloud]]);
  });
});
