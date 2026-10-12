/**
 * Signaling endpoint failover: which URLs to try, in what order, and which to
 * prefer next time. The signaling server is a single hosted process, so its
 * downtime takes the whole app with it (media is P2P and survives, but nobody
 * can JOIN).
 *
 * Pure, so the ordering and rotation rules are unit-testable without sockets —
 * useSignaling owns the WebSocket and the timers, as it does for reconnectPolicy.
 */

/**
 * Worth enforcing rather than assuming: a Space carries its own
 * `customSignalingUrl`, so this list is user-supplied config, and an
 * unvalidated string becomes whatever the WebSocket constructor makes of it —
 * the same reasoning that scheme-allowlists shell.openExternal.
 */
const ALLOWED_PROTOCOLS = new Set(['ws:', 'wss:']);

/**
 * A bare `host:port` is the natural thing to type for a LAN server, so a missing
 * scheme is filled in as `ws://` rather than rejected. That check must be
 * TEXTUAL: `new URL('192.168.1.5:8080')` does NOT throw — it parses as scheme
 * `192.168.1.5:` with no host — so detecting a missing scheme by trying to parse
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
  // distinct endpoint from `ws://h:8080`, so drop a lone slash.
  const text = url.toString();
  return url.pathname === '/' && !url.search && !url.hash ? text.slice(0, -1) : text;
}

/** Why a typed signaling address is refused, or null. '' passes: it means the default server. */
export function signalingUrlError(text: string): string | null {
  return !text.trim() || normalizeEndpoint(text) ? null : 'Enter a WebSocket address, e.g. ws://192.168.1.50:8080 or wss://example.com';
}

/** Order preserved, duplicates collapsed, unusable entries dropped. */
export function parseEndpointList(raw: string | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(',')) {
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
  fallbackUrls?: readonly string[];
  /** The endpoint that most recently produced a `welcome`, promoted to the front while still configured. */
  preferredUrl?: string;
}

/**
 * The primary is the Space's pinned URL when it has one, otherwise the app
 * default — deliberately alternatives rather than both being tried: a Space
 * pinned to a private deployment must never quietly fail over to the public
 * server, which would send its join (and its join secret) somewhere that accepts
 * anything, and resurrect the Space there under the same id.
 *
 * An empty result means nothing usable is configured at all — the caller must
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
  push(normalizeEndpoint(sources.spaceUrl ?? '') ? sources.spaceUrl : sources.defaultUrl);
  for (const url of sources.fallbackUrls ?? []) push(url);

  // Only ever a REORDER of endpoints still configured: a stale preference for a
  // URL the user has since removed must not resurrect it, hence reading from
  // `seen` rather than pushing.
  const preferred = sources.preferredUrl ? normalizeEndpoint(sources.preferredUrl) : null;
  if (preferred && seen.has(preferred)) {
    return [preferred, ...ordered.filter((url) => url !== preferred)];
  }
  return ordered;
}

/**
 * Rotation happens on EVERY failed attempt, not after the reconnect burst is
 * exhausted: that burst runs ~85s (see reconnectPolicy), and waiting it out
 * before trying the second host would defeat the point. Wrapping is deliberate —
 * an endpoint that recovers mid-outage is picked up on the next lap.
 */
export function nextEndpointIndex(current: number, total: number): number {
  if (!Number.isFinite(current) || total <= 1) return 0;
  const safe = Math.max(0, Math.floor(current));
  return (safe + 1) % total;
}

/**
 * Bounded rather than permanent, because this is a recovery aid and not a
 * preference in the user's sense: a group that failed over to a friend's PC
 * would otherwise keep starting there forever once the hosted server came back,
 * quietly parking everyone on the least reliable option available.
 */
export const ENDPOINT_PREFERENCE_TTL_MS = 12 * 60 * 60 * 1000;

export interface EndpointPreference {
  url: string;
  /** Epoch ms of the last successful connection. */
  at: number;
}

/**
 * A timestamp in the FUTURE is treated as stale, not as maximally fresh: it
 * means the clock moved (DST correction, NTP jump, dead CMOS battery), and
 * honouring it would pin the preference for up to the TTL past the correction.
 */
export function freshEndpointPreference(
  preference: EndpointPreference | undefined,
  now: number,
): string {
  if (!preference || typeof preference.url !== 'string' || typeof preference.at !== 'number') {
    return '';
  }
  const age = now - preference.at;
  return age >= 0 && age <= ENDPOINT_PREFERENCE_TTL_MS ? preference.url : '';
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
