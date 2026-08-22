import { MAX_AVATAR_DATA_URL_LEN, MAX_BANNER_DATA_URL_LEN } from '@chickadee/shared';

export const PORT = Number(process.env.PORT ?? 8080);

/**
 * Per-instance settings, separated from the resource bounds below because these
 * are the only ones an EMBEDDED server needs to override. The desktop app can
 * run this same server in-process as a local backup for when the hosted one is
 * down, and it picks its own port (8080 is routinely taken) — the MAX_* bounds
 * are fine at their defaults there and stay module-level env reads.
 */
export interface SignalingConfig {
  port: number;
  joinSecret: string;
  allowedOrigins: string[];
}


/** Cap on a single inbound WS frame. The largest legitimate message is a Space
 *  banner or avatar data URL; everything else is tiny. Keeps a small headroom
 *  over the larger of the two caps. */
export const MAX_WS_PAYLOAD = Math.max(MAX_AVATAR_DATA_URL_LEN, MAX_BANNER_DATA_URL_LEN) + 8 * 1024;

/** Per-connection message rate limit (generous — well above WebRTC ICE trickle bursts). */
export const MSG_RATE_LIMIT = 200;
export const MSG_RATE_WINDOW_MS = 1000;

/**
 * Optional Origin allowlist (comma-separated env). The Electron client sends no
 * Origin, so an empty allowlist permits all (current behaviour); set it to lock
 * the hosted server to known origins. CSWSH risk is low here (no cookies/auth),
 * but this plus the rate limit + payload cap blunt browser-based resource abuse.
 */
export const ALLOWED_ORIGINS = (process.env.CHICKADEE_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

/**
 * Optional shared join secret. Rooms are otherwise reachable by anyone who knows
 * the (locally-generated, non-secret) spaceId, so set CHICKADEE_JOIN_SECRET on a
 * private deployment to require a matching `secret` in every `join`. Empty =
 * open server (default; the public client sends no secret).
 */
export const JOIN_SECRET = process.env.CHICKADEE_JOIN_SECRET ?? '';

/** Read a positive-integer env override, falling back to `fallback` for anything unusable. */
function envCount(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

// --- Resource bounds ------------------------------------------------------
//
// The server is a single in-memory process on a small instance, so every
// unbounded map or connection count is an eventual OOM. These are deliberately
// generous (a legitimate deployment should never touch them) and all
// env-overridable, so a larger instance can raise them without a code change.

/**
 * Hard cap on concurrent sockets. Past this the server refuses new connections
 * outright rather than degrading for everyone already connected — a full room
 * that still works beats a server that dies.
 */
export const MAX_CONNECTIONS = envCount('CHICKADEE_MAX_CONNECTIONS', 2_000);

/**
 * Concurrent sockets from one client IP. Generous on purpose: a household (or
 * anyone behind carrier-grade NAT) shares one address, so this is an anti-flood
 * bound, not a fairness quota.
 */
export const MAX_CONNECTIONS_PER_IP = envCount('CHICKADEE_MAX_CONNECTIONS_PER_IP', 25);

/**
 * Distinct members allowed in one Space. Bounds `broadcastSpace` fan-out, which
 * is the only per-message cost in the server that isn't already capped by the
 * 8-per-room limit. A Space is a friend group with several rooms, so this is far
 * above any real use.
 */
export const MAX_SPACE_MEMBERS = envCount('CHICKADEE_MAX_SPACE_MEMBERS', 100);

/**
 * Distinct Spaces retaining sticky governance state (owner/identities/bans/
 * lock). These maps deliberately survive a Space emptying out, so without a cap
 * they grow for the process's whole lifetime. Entries are tiny; the cap is high
 * enough that eviction only ever reaches genuinely long-abandoned Spaces.
 */
export const MAX_STICKY_SPACES = envCount('CHICKADEE_MAX_STICKY_SPACES', 2_000);

/**
 * Distinct Spaces retaining a banner. Kept far tighter than MAX_STICKY_SPACES
 * because a banner is up to MAX_BANNER_DATA_URL_LEN (400 KB) against ~100 bytes
 * for the rest of a Space's sticky state — three orders of magnitude apart, so
 * one shared cap would either leak hundreds of MB or throw away governance data
 * far too eagerly. Eviction here is self-healing: the next joiner re-seeds the
 * banner from its own local cache (see handleJoin).
 */
export const MAX_STICKY_BANNERS = envCount('CHICKADEE_MAX_STICKY_BANNERS', 128);

/**
 * Identity bindings retained per Space. Bans are already capped
 * (MAX_BANNED_USERS) and rooms by MAX_ROOMS, but identities grow with every
 * distinct userId that has ever joined, so one Space could otherwise be inflated
 * indefinitely by a client cycling userIds.
 */
export const MAX_IDENTITIES_PER_SPACE = envCount('CHICKADEE_MAX_IDENTITIES_PER_SPACE', 256);

/** The config the standalone (Docker / `bun src/index.ts`) server runs with. */
export function loadConfigFromEnv(): SignalingConfig {
  return { port: PORT, joinSecret: JOIN_SECRET, allowedOrigins: ALLOWED_ORIGINS };
}
