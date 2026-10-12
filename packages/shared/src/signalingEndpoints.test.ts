import { describe, expect, it } from 'vitest';
import {
  ENDPOINT_PREFERENCE_TTL_MS,
  endpointLabel,
  freshEndpointPreference,
  nextEndpointIndex,
  normalizeEndpoint,
  parseEndpointList,
  resolveEndpoints,
  signalingUrlError,
} from './signalingEndpoints';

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

  it('promotes the last-known-good endpoint to the front', () => {
    expect(
      resolveEndpoints({
        defaultUrl: 'wss://primary:1',
        fallbackUrls: ['ws://backup:2'],
        preferredUrl: 'ws://backup:2',
      }),
    ).toEqual(['ws://backup:2', 'wss://primary:1']);
  });

  it('matches the preferred endpoint in canonical form, not by raw string', () => {
    expect(
      resolveEndpoints({
        defaultUrl: 'wss://primary:1',
        fallbackUrls: ['ws://backup:2'],
        preferredUrl: 'WS://Backup:2/',
      }),
    ).toEqual(['ws://backup:2', 'wss://primary:1']);
  });

  it('ignores a preference for an endpoint no longer configured, never resurrecting it', () => {
    expect(
      resolveEndpoints({ defaultUrl: 'wss://primary:1', preferredUrl: 'ws://removed:9' }),
    ).toEqual(['wss://primary:1']);
  });

  it('is a no-op when the preferred endpoint is already first', () => {
    expect(
      resolveEndpoints({
        defaultUrl: 'wss://primary:1',
        fallbackUrls: ['ws://backup:2'],
        preferredUrl: 'wss://primary:1',
      }),
    ).toEqual(['wss://primary:1', 'ws://backup:2']);
  });
});

describe('nextEndpointIndex', () => {
  it('advances one step', () => {
    expect(nextEndpointIndex(0, 3)).toBe(1);
    expect(nextEndpointIndex(1, 3)).toBe(2);
  });

  it('wraps, so an endpoint that recovers mid-outage is retried on the next lap', () => {
    expect(nextEndpointIndex(2, 3)).toBe(0);
  });

  it('stays put for a single endpoint or an empty list', () => {
    expect(nextEndpointIndex(0, 1)).toBe(0);
    expect(nextEndpointIndex(0, 0)).toBe(0);
  });

  it('recovers from a garbage index instead of returning NaN', () => {
    expect(nextEndpointIndex(Number.NaN, 3)).toBe(0);
    expect(nextEndpointIndex(-5, 3)).toBe(1);
  });
});

describe('freshEndpointPreference', () => {
  const NOW = 1_700_000_000_000;

  it('returns a recent preference', () => {
    expect(freshEndpointPreference({ url: 'ws://a:1', at: NOW - 1000 }, NOW)).toBe('ws://a:1');
  });

  it('returns one recorded exactly now', () => {
    expect(freshEndpointPreference({ url: 'ws://a:1', at: NOW }, NOW)).toBe('ws://a:1');
  });

  it('keeps it right up to the TTL boundary', () => {
    expect(freshEndpointPreference({ url: 'ws://a:1', at: NOW - ENDPOINT_PREFERENCE_TTL_MS }, NOW)).toBe(
      'ws://a:1',
    );
  });

  it('drops it past the TTL, so a group drifts back to the primary once it recovers', () => {
    expect(
      freshEndpointPreference({ url: 'ws://a:1', at: NOW - ENDPOINT_PREFERENCE_TTL_MS - 1 }, NOW),
    ).toBe('');
  });

  it('treats a FUTURE timestamp as stale rather than maximally fresh', () => {
    expect(freshEndpointPreference({ url: 'ws://a:1', at: NOW + 60_000 }, NOW)).toBe('');
  });

  it('handles a missing or malformed record', () => {
    expect(freshEndpointPreference(undefined, NOW)).toBe('');
    expect(freshEndpointPreference({ url: 'ws://a:1' } as never, NOW)).toBe('');
    expect(freshEndpointPreference({ at: NOW } as never, NOW)).toBe('');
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
