import { MAX_SPACE_ROSTER, SEALED_AVATAR_MAX_LEN, SEALED_BANNER_MAX_LEN, SOURCE_URL } from '@chickadee/shared';

export const PORT = Number(process.env.PORT ?? 8080);

/**
 * Separated from the resource bounds below because these are the only settings
 * an EMBEDDED server needs to override: the desktop app runs this same server
 * in-process and picks its own port (8080 is routinely taken) and a far lower
 * connection cap, while the other MAX_* bounds are fine at their defaults there.
 */
export interface SignalingConfig {
  port: number;
  joinSecret: string;
  allowedOrigins: string[];
  /**
   * Read the client address from `x-forwarded-for`; default true, since a hosted server sits behind a proxy that
   * appends it. `CHICKADEE_TRUST_PROXY=false` turns it off for a server clients reach directly, where the header is
   * the client's own word and would let it past the per-address cap.
   */
  trustProxy?: boolean;
  /** Where this server's source is published (AGPL-3.0 section 13); '' sends none, unset sends the public repo. */
  sourceUrl?: string;
  /** Set by the desktop app's in-app server only: other machines reach just the Spaces `serves` accepts, and `RunningSignalingServer.seed` makes a Space known with the host's own record of it; unset (every deployed server) changes nothing; `joined` gets each successful join's socket address (`req.socket.remoteAddress`, never a header). */
  hosted?: {
    serves: (spaceId: string) => boolean;
    joined?: (address: string) => void;
    /** A backup host's gate: true while a higher-ranked host holds the Space, so another machine's probe and join are refused unless the Space is already live here. */
    standby?: (spaceId: string) => Promise<boolean>;
    /** Serves the Space as a backup host, below its primary: read-only for unsigned Space state, and a locked Space's grace starts at each takeover. */
    backup?: (spaceId: string) => boolean;
    /** The embedder is told a Space's sticky state changed (owner, ledger, backups, rooms, name, banner, accent), even with nobody connected. */
    changed?: (spaceId: string) => void;
  };
  /** PEM certificate and key: set by the desktop app's in-app server only, whose addresses name the certificate's fingerprint; a deployed server sits behind a proxy that terminates TLS. */
  tls?: { cert: string; key: string };
  /** Sockets past which new ones are refused; default `MAX_CONNECTIONS`. */
  maxConnections?: number;
}


/** The largest legitimate message is a join carrying both a full avatar and a full banner; server.test.ts sends the worst one. */
export const MAX_WS_PAYLOAD = SEALED_AVATAR_MAX_LEN + SEALED_BANNER_MAX_LEN + 128 * 1024;

/**
 * Several times a full-room join: an offer or answer and every ICE candidate for seven links came to about 110 messages
 * in its first second on a PC gathering 13 candidates a link (measured 2026-11-13), and one with more network adapters
 * gathers twice that; a join that trips this closes 1008, reconnects and sends the same burst again.
 */
export const MSG_RATE_LIMIT = 1000;
export const MSG_RATE_WINDOW_MS = 1000;
/** Bytes per MSG_RATE_WINDOW_MS: the frame cap alone lets 1000 messages carry ~780 MB a second to parse. Two worst-case joins still fit. */
export const MSG_BYTE_RATE_LIMIT = 2 * MAX_WS_PAYLOAD;

/**
 * A backstop against a modified client, not a UX gate: every listener already
 * runs its own token bucket, so what this bounds is relay fan-out. Well above
 * the client's own 6/min sustained policy, so a compliant client is never
 * charged. Unlike MSG_RATE_LIMIT, exceeding it drops the trigger rather than
 * closing the socket: a soundboard flood is no reason to end someone's call.
 */
export const SOUNDBOARD_RATE_LIMIT = 40;
export const SOUNDBOARD_RATE_WINDOW_MS = 60_000;

/** Stops per connection per SOUNDBOARD_RATE_WINDOW_MS, on the same terms; a compliant client sends at most 15. */
export const SOUNDBOARD_STOP_RATE_LIMIT = 20;

/**
 * Shared-folder requests and notices per connection, dropped past it like the
 * soundboard window. An open browser's conditional refresh costs two a minute,
 * so a compliant client never comes near it.
 */
export const SHARED_FOLDER_RATE_LIMIT = 60;
export const SHARED_FOLDER_RATE_WINDOW_MS = 60_000;

/**
 * Chat lines, reactions and whispers per connection, dropped past it like the
 * soundboard's window: the socket-wide limit alone lets a modified client fill
 * every member's log, notifications and read-aloud at 200 a second. A person
 * types far below it, and a compliant client reacts at most once per 600 ms
 * (17 in the window).
 */
export const CHAT_RATE_LIMIT = 30;
export const CHAT_RATE_WINDOW_MS = 10_000;

/**
 * File offers per connection, dropped past it: each opens a prompt, and a
 * receiver declining a flood would spend its own socket's limit on the
 * declines. A compliant client sends one per push, so a minute of drops onto
 * people's rows stays far below it.
 */
export const FILE_OFFER_RATE_LIMIT = 20;
export const FILE_OFFER_RATE_WINDOW_MS = 60_000;

/**
 * Space-wide mirrors (name, avatar, accent, voice, status, ...) and room switches per connection: each fans a message
 * to up to 99 members, an avatar's whole presence among them. Past the limit the LATEST waits for the window to lapse
 * instead of being dropped, because the client never resends state its Local Peer believes the server already holds.
 */
export const SPACE_MIRROR_RATE_LIMIT = 10;
export const SPACE_MIRROR_RATE_WINDOW_MS = 10_000;
export const ROOM_SWITCH_RATE_LIMIT = 10;
export const ROOM_SWITCH_RATE_WINDOW_MS = 10_000;

/**
 * The Electron client sends no Origin, so an empty allowlist permits all
 * (current behaviour). CSWSH risk is low here (no cookies/auth), but this plus
 * the rate limit and payload cap blunt browser-based resource abuse.
 */
export const ALLOWED_ORIGINS = (process.env.CHICKADEE_ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

/**
 * Rooms are otherwise reachable by anyone who knows the (locally-generated,
 * non-secret) spaceId. Empty = open server, the default; the public client sends
 * no secret.
 */
export const JOIN_SECRET = process.env.CHICKADEE_JOIN_SECRET ?? '';

function envCount(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
}

// The server is a single in-memory process on a small instance, so every
// unbounded map or connection count is an eventual OOM. The bounds below are
// deliberately generous (a legitimate deployment should never touch them) and
// all env-overridable, so a larger instance can raise them without a code change.

/** Past this the server refuses new sockets outright rather than degrading for everyone already connected. */
export const MAX_CONNECTIONS = envCount('CHICKADEE_MAX_CONNECTIONS', 2_000);

/**
 * New connections per address per CONNECTION_RATE_WINDOW_MS, checked by the in-app server before its TLS handshake: a
 * household reconnecting after a host restart (a probe and a join each) stays under it, while a handshake flood ran at
 * about 700 a second from one address and held most of a core.
 */
export const CONNECTION_RATE_LIMIT = envCount('CHICKADEE_CONNECTION_RATE_PER_IP', 20);
export const CONNECTION_RATE_WINDOW_MS = 1000;

/** Generous on purpose: a household (or anyone behind CGNAT) shares one address, so this is anti-flood, not a fairness quota. */
export const MAX_CONNECTIONS_PER_IP = envCount('CHICKADEE_MAX_CONNECTIONS_PER_IP', 25);

/** ms a socket may stay open without a valid `join` before it is terminated, so an idle socket cannot hold a connection slot. */
export const JOIN_DEADLINE_MS = envCount('CHICKADEE_JOIN_DEADLINE_MS', 10_000);

/** Bytes queued to one socket before it is dropped: a client that stops reading would otherwise hold every reply until the heartbeat reaps it. */
export const MAX_BUFFERED_BYTES = envCount('CHICKADEE_MAX_BUFFERED_BYTES', 8 * 1024 * 1024);

/** Bounds `broadcastSpace` fan-out: the only per-message cost not already capped by the 8-per-room limit. At most MAX_SPACE_ROSTER, which is all a client lists. */
export const MAX_SPACE_MEMBERS = Math.min(envCount('CHICKADEE_MAX_SPACE_MEMBERS', 100), MAX_SPACE_ROSTER);

/**
 * Entries are tiny. Only a Space idle past STICKY_IDLE_EVICT_MS is evicted, so a
 * flood of new spaceIds cannot drop an active Space's governance; with nothing
 * evictable, a join that would create a new Space is refused instead.
 */
export const MAX_STICKY_SPACES = envCount('CHICKADEE_MAX_STICKY_SPACES', 2_000);

/** ms since a Space's last join or last connection leaving before its sticky state may be evicted. */
export const STICKY_IDLE_EVICT_MS = envCount('CHICKADEE_STICKY_IDLE_EVICT_MS', 24 * 60 * 60 * 1000);

/**
 * Far tighter than MAX_STICKY_SPACES because a banner is up to 400 KB against
 * a few hundred bytes for the rest of a Space's sticky state: three orders of magnitude
 * apart, so one shared cap would either leak hundreds of MB or discard
 * governance data far too eagerly. Eviction here is self-healing: the next
 * joiner re-seeds the banner from its own local cache.
 */
export const MAX_STICKY_BANNERS = envCount('CHICKADEE_MAX_STICKY_BANNERS', 128);

/**
 * Space chat catch-up buffers outlive the Space emptying, like banners, and are
 * the next-largest sticky entry (up to CHAT_REPLAY_MAX lines, ~50 KB at worst).
 * Eviction costs only the replay: every member who was there keeps their own log.
 */
export const MAX_STICKY_SPACE_CHATS = envCount('CHICKADEE_MAX_STICKY_SPACE_CHATS', 256);

/**
 * Bans are capped (MAX_PERSON_LIST, a further ban is refused) and rooms by MAX_ROOMS, but the roster
 * grows with every distinct userId that joins, so one Space could otherwise be
 * inflated indefinitely by a client cycling identities. At most MAX_SPACE_ROSTER, which is all a client lists.
 */
export const MAX_IDENTITIES_PER_SPACE = Math.min(envCount('CHICKADEE_MAX_IDENTITIES_PER_SPACE', 256), MAX_SPACE_ROSTER);

export function loadConfigFromEnv(): SignalingConfig {
  return {
    port: PORT,
    joinSecret: JOIN_SECRET,
    allowedOrigins: ALLOWED_ORIGINS,
    trustProxy: !/^(0|false)$/i.test(process.env.CHICKADEE_TRUST_PROXY ?? ''),
    sourceUrl: process.env.CHICKADEE_SOURCE_URL ?? SOURCE_URL,
  };
}
