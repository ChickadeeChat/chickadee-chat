/**
 * Signaling endpoint failover: which URLs to try, in what order, and which one
 * to prefer next time.
 *
 * The signaling server is a single hosted process, so its downtime takes the
 * whole app with it (media is P2P and survives, but nobody can JOIN). These
 * helpers let a client carry an ordered list of endpoints and walk it instead
 * of retrying one dead host forever.
 *
 * Pure (plain values in, plain values out) so the ordering and rotation rules
 * are unit-testable without sockets — useSignaling owns the WebSocket and the
 * timers, exactly as it does for reconnectPolicy.
 */

/**
 * A signaling endpoint may only be a WebSocket URL. Worth enforcing rather than
 * assuming: a Space carries its own `customSignalingUrl`, so this list is
 * user-supplied config, and the same reasoning that scheme-allowlists
 * shell.openExternal applies — an unvalidated string here becomes whatever the
 * WebSocket constructor makes of it.
 */
const ALLOWED_PROTOCOLS = new Set(['ws:', 'wss:']);

/**
 * Canonicalize one endpoint, or null if it isn't a usable WebSocket URL.
 *
 * A bare `host:port` is the natural thing to type for a LAN server, so a
 * missing scheme is filled in as `ws://` rather than rejected. That check must
 * be TEXTUAL: `new URL('192.168.1.5:8080')` does not throw — it parses as
 * scheme `192.168.1.5:` with no host — so detecting a missing scheme by trying
 * to parse would silently accept the typo case as a valid-looking URL.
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

  // URL already lowercases scheme + host and drops a default port, which is
  // most of what dedupe needs. It also appends a root path, and `ws://h:8080/`
  // is not a distinct endpoint from `ws://h:8080`, so drop a lone slash.
  const text = url.toString();
  return url.pathname === '/' && !url.search && !url.hash ? text.slice(0, -1) : text;
}

/**
 * Split a comma-separated endpoint list (a `CHICKADEE_SIGNALING_URLS` env var,
 * or the Settings text field) into normalized entries, dropping anything
 * unusable. Order is preserved; duplicates are collapsed.
 */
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
  /** The active Space's own pinned URL. '' / undefined = use the app default. */
  spaceUrl?: string;
  /** Build-time or env default (what main resolves into `window.chickadee.signalingUrl`). */
  defaultUrl?: string;
  /** User-configured fallbacks, tried in order after the primary. */
  fallbackUrls?: readonly string[];
  /**
   * The endpoint that most recently produced a `welcome`. Promoted to the front
   * when it is still configured, so relaunching mid-outage doesn't replay the
   * whole walk from a primary already known to be down.
   */
  preferredUrl?: string;
}

/**
 * Build the ordered, deduped endpoint list to walk.
 *
 * The primary is the Space's pinned URL when it has one, otherwise the app
 * default. Those two are deliberately alternatives rather than both being
 * tried: a Space pinned to a private deployment must never quietly fail over
 * to the public server, which would send its join (and its join secret) to a
 * server that accepts anything, and resurrect the Space there under the same
 * id. Fallbacks the user configured themselves are still appended in both
 * cases - those are the user's own choice of where they are willing to land.
 *
 * Everyone in a Space walks the same list in the same order, so a group that
 * shares a configuration converges on the same endpoint rather than splitting.
 * They can still split while only some members have failed over, which is
 * inherent to failover - hence useSignaling surfacing the active endpoint, so
 * "the room looks empty" is legible rather than mysterious.
 *
 * An empty result means nothing usable is configured at all - the caller must
 * decide what to do rather than being handed a silently-broken default.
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

  // Sticky last-known-good is only ever a REORDER of endpoints that are still
  // configured. A stale preference for a URL the user has since removed must
  // not resurrect it, so this reads from `seen` rather than pushing.
  const preferred = sources.preferredUrl ? normalizeEndpoint(sources.preferredUrl) : null;
  if (preferred && seen.has(preferred)) {
    return [preferred, ...ordered.filter((url) => url !== preferred)];
  }
  return ordered;
}

/**
 * The endpoint to try after the one at `current` failed.
 *
 * Rotation happens on EVERY failed attempt, not after the reconnect burst is
 * exhausted: that burst runs ~85s (see reconnectPolicy), and waiting it out
 * before trying the second host would defeat the point of having one. Wrapping
 * is deliberate — the burst keeps cycling the whole list, so an endpoint that
 * recovers mid-outage is picked up on the next lap.
 */
export function nextEndpointIndex(current: number, total: number): number {
  if (!Number.isFinite(current) || total <= 1) return 0;
  const safe = Math.max(0, Math.floor(current));
  return (safe + 1) % total;
}

/**
 * How long a last-known-good endpoint keeps priority over the configured
 * primary.
 *
 * Bounded rather than permanent, because the preference is a recovery aid and
 * not a preference in the user's sense. A group that fails over to a friend's
 * PC during an outage would otherwise keep starting there forever once the
 * hosted server came back — quietly parking everyone on the least reliable
 * option available. Long enough to span an outage and the sleep after it,
 * short enough that recovery is automatic instead of manual.
 */
export const ENDPOINT_PREFERENCE_TTL_MS = 12 * 60 * 60 * 1000;

/** A remembered working endpoint and when it last worked. */
export interface EndpointPreference {
  url: string;
  /** Epoch ms of the last successful connection. */
  at: number;
}

/**
 * The remembered endpoint if it is still recent enough to act on, else ''.
 *
 * A timestamp in the FUTURE is treated as stale, not as maximally fresh: it
 * means the clock moved (a timezone/DST correction, an NTP jump, a dead CMOS
 * battery), and honouring it would pin the preference for up to the TTL past
 * whenever the clock is corrected.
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

/** Short human label for status text ("Trying chickadee-signaling.onrender.com..."). */
export function endpointLabel(url: string): string {
  const normalized = normalizeEndpoint(url);
  if (!normalized) return url;
  try {
    return new URL(normalized).host;
  } catch {
    return normalized;
  }
}
