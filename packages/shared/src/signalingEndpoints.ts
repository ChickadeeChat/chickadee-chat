/**
 * Signaling endpoint failover: which URLs to try, in what order. The signaling
 * server is a single hosted process, so its downtime takes the whole app with it
 * (media is P2P and survives, but nobody can JOIN).
 *
 * Pure, so the ordering and rotation rules are unit-testable without sockets:
 * useSignaling owns the WebSocket and the timers, as it does for reconnectPolicy.
 */

import type { LedgerHost } from './ledger';

/** Where this app's source is published; a server offers it (AGPL-3.0 section 13) unless its operator points elsewhere. */
export const SOURCE_URL = 'https://github.com/AshesX/chickadee-chat';

/**
 * Worth enforcing rather than assuming: a Space carries its own
 * `customSignalingUrl`, so this list is user-supplied config, and an
 * unvalidated string becomes whatever the WebSocket constructor makes of it:
 * the same reasoning that scheme-allowlists shell.openExternal.
 */
const ALLOWED_PROTOCOLS = new Set(['ws:', 'wss:']);

/**
 * A bare `host:port` is the natural thing to type for a LAN server, so a missing
 * scheme is filled in as `ws://` rather than rejected. That check must be
 * TEXTUAL: `new URL('192.168.1.5:8080')` does NOT throw; it parses as scheme
 * `192.168.1.5:` with no host, so detecting a missing scheme by trying to parse
 * would silently accept the typo case as a valid-looking URL.
 */
export function normalizeEndpoint(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const withScheme = trimmed.includes('://') ? trimmed : `ws://${trimmed}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }

  if (!ALLOWED_PROTOCOLS.has(url.protocol) || !url.hostname) return null;

  // URL lowercases scheme + host and drops a default port, which is most of what
  // dedupe needs. It also appends a root path, and `ws://h:8080/` is not a
  // distinct endpoint from `ws://h:8080`, so drop a lone slash. A fragment is dropped
  // too: the WebSocket constructor throws on one.
  url.hash = '';
  const text = url.toString();
  return url.pathname === '/' && !url.search ? text.slice(0, -1) : text;
}

/** A loopback address names whichever PC dials it, so it never rides an invite code. */
export function isLoopbackEndpoint(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host.startsWith('127.') || host === '[::1]';
  } catch {
    return false;
  }
}

/** A LAN or link-local address: reachable only from the same network, which is the path a LAN member must not lose to a router that cannot loop the public address back. */
export function isPrivateNetworkEndpoint(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    if (host.startsWith('[')) return /^\[(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/i.test(host);
    const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
    if (!m) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  } catch {
    return false;
  }
}

/** A hosted server's address as members dial it: `wss:` naming the certificate's fingerprint, which is all its trust (`certificateAllowed` in main). */
export function withFingerprint(url: string, fp: string): string {
  const parsed = new URL(url);
  parsed.protocol = 'wss:';
  parsed.search = `fp=${fp}`;
  return parsed.toString();
}

/** A certificate fingerprint (a SHA-256, base64url) in shape, else ''. */
export function sanitizeFingerprint(value: unknown): string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : '';
}

/** The certificate fingerprint a hosted server's `wss:` address names, or null: nothing checks one on `ws:`, nor one of another shape. */
export function fingerprintOf(url: string): string | null {
  const normalized = normalizeEndpoint(url);
  if (!normalized) return null;
  const parsed = new URL(normalized);
  const fp = sanitizeFingerprint(parsed.searchParams.get('fp'));
  return parsed.protocol === 'wss:' && fp ? fp : null;
}

/** Which server an address reaches: a hosted one by its fingerprint, so all of one PC's addresses are one host; any other by its address. */
export function endpointHost(url: string): string {
  const fp = fingerprintOf(url);
  return fp ? `fp:${fp}` : (normalizeEndpoint(url) ?? url);
}

/** The walk grouped by host, each host's addresses in walk order; rank 0 is the primary. The ledger's hosts set the order when it lists any, else the walk's first appearance does, so the pin's host leads. */
export function hostRanks(walk: readonly string[], ledgerHosts: readonly LedgerHost[] = []): string[][] {
  const groups = new Map<string, string[]>();
  for (const url of walk) {
    const host = endpointHost(url);
    groups.set(host, [...(groups.get(host) ?? []), url]);
  }
  const listed = ledgerHosts.map((h) => ('url' in h ? endpointHost(h.url) : `fp:${h.fp}`));
  const ranked = [...new Set(listed)].filter((host) => groups.has(host));
  return [...ranked, ...[...groups.keys()].filter((host) => !ranked.includes(host))].map((host) => groups.get(host)!);
}

/** An address as a person reads it: the fingerprint is the app's, and a copy keeps it. */
export function withoutFingerprint(url: string): string {
  return url.replace(/\/?\?fp=[\w-]*$/, '');
}

/** The address a person typed as theirs, as an endpoint: a bare name takes `port`, a typed port or scheme stays; null when empty or refused. */
export function ownAddressUrl(text: string, port: number): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  return normalizeEndpoint(trimmed.includes('://') || /:\d+$/.test(trimmed) ? trimmed : `ws://${trimmed}:${port}`);
}

/** Why a typed signaling address is refused, or null. '' passes: it means the default server. */
export function signalingUrlError(text: string): string | null {
  return !text.trim() || normalizeEndpoint(text) ? null : 'Enter a WebSocket address, e.g. ws://192.168.1.50:8080 or wss://example.com';
}

export const MAX_SIGNALING_URL_LEN = 256;

/** Order preserved, duplicates collapsed, unusable or over-long entries dropped; `explicitScheme` also drops a bare `host:port`, `max` stops after that many kept. */
export function parseEndpointList(raw: string | undefined, { explicitScheme = false, max = Infinity } = {}): string[] {
  if (!raw) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
    if (out.length >= max) break;
    if (part.trim().length > MAX_SIGNALING_URL_LEN || (explicitScheme && !/^wss?:\/\//i.test(part.trim()))) continue;
    const normalized = normalizeEndpoint(part);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

export interface EndpointSources {
  /** '' / undefined = use the app default. */
  spaceUrl?: string;
  defaultUrl?: string;
  /** The Space's owner-managed backups: follow the primary, pinned or not. */
  fallbackUrls?: readonly string[];
  /** App-level backups: back the app default only, never a pinned `spaceUrl`. */
  defaultFallbackUrls?: readonly string[];
}

/**
 * The primary is the Space's pinned URL when it has one, otherwise the app
 * default; deliberately alternatives rather than both being tried: a Space
 * pinned to a private deployment must never quietly fail over to the public
 * server, which would send its join (and its join secret) somewhere that accepts
 * anything, and resurrect the Space there under the same id. For the same
 * reason the app-level `defaultFallbackUrls` follow only a primary that came
 * from `defaultUrl`.
 *
 * An empty result means nothing usable is configured at all: the caller must
 * decide, rather than being handed a silently-broken default.
 */
export function resolveEndpoints(sources: EndpointSources): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();

  const push = (raw: string | undefined): void => {
    if (!raw) return;
    const normalized = normalizeEndpoint(raw);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    ordered.push(normalized);
  };

  // A Space's pinned URL REPLACES the default rather than preceding it.
  const pinned = normalizeEndpoint(sources.spaceUrl ?? '') !== null;
  push(pinned ? sources.spaceUrl : sources.defaultUrl);
  for (const url of sources.fallbackUrls ?? []) push(url);
  if (!pinned) for (const url of sources.defaultFallbackUrls ?? []) push(url);
  return ordered;
}

/** Short label for status text ("Trying chickadee-signaling.onrender.com..."). */
export function endpointLabel(url: string): string {
  const normalized = normalizeEndpoint(url);
  if (!normalized) return url;
  try {
    return new URL(normalized).host;
  } catch {
    return normalized;
  }
}
