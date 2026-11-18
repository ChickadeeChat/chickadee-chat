// Reconnect + heartbeat policy for the signaling connection. Pure math/predicates
// so the backoff curve and dead-socket detection are unit-testable; useSignaling
// owns the timers and sockets.

export const PING_INTERVAL_MS = 8_000;
/**
 * No pong for this long = dead/half-open socket → force-close and reconnect.
 * WS rides TCP, so a live connection never loses frames: this only guards
 * half-open sockets. 2× the ping interval still tolerates suspend blips
 * without a spurious close (which would cost a full mesh rebuild). Kept
 * tighter than the old 2.5x/25s pairing now that the `online`-event handler
 * covers the fast path for OS-visible network transitions: this timeout's
 * remaining job is the long tail neither a clean close nor an `online` event
 * ever fires for (an ISP-side blackhole, a NAT silently dropping the mapping).
 */
export const PONG_TIMEOUT_MS = 16_000;
/**
 * A connect the server has not answered by now is given up and the next
 * endpoint tried: one that accepts the connection and never replies held it
 * past 150 s (measured, Electron 45), so a hung primary never failed over. A
 * sleeping Render backup that needs longer to wake is woken by the attempt and
 * answers a later lap.
 */
export const CONNECT_TIMEOUT_MS = 15_000;
export const BASE_RECONNECT_MS = 1_000;
export const MAX_RECONNECT_MS = 10_000;
export const MAX_RECONNECT_ATTEMPTS = 10;
/**
 * Once the fast exponential burst above is exhausted, keep retrying forever at
 * this slow, indefinite cadence rather than giving up permanently: an outage
 * longer than the ~85s burst (router reboot, ISP blip, long suspend) is common
 * and shouldn't strand the user with no automatic recovery path.
 */
export const COOLDOWN_RECONNECT_MS = 60_000;
/**
 * How long an `online` event gets to prove a seemingly-open socket is actually
 * live (via a ping/pong round trip) before we force-close it and let the
 * normal reconnect path take over. Deliberately far below PONG_TIMEOUT_MS:
 * the whole point is short-circuiting that longer passive wait.
 */
export const ONLINE_PROBE_TIMEOUT_MS = 4_000;
/** How often a client on a backup endpoint checks whether the primary answers again. */
export const FAIL_BACK_INTERVAL_MS = 60_000;
// Above a host's restart (an update install took 19-25 s from quit to the next start, four installs in the local log 2026-10-31..11-18) and well under the ~85 s burst.
export const FAILOVER_HOLD_MS = 40_000;

/** The next host to try, wrapping within 0..min(ceiling, count - 1). */
export function nextHostIndex(current: number, count: number, ceiling: number): number {
  const top = Math.min(ceiling, count - 1);
  return top <= 0 || current >= top ? 0 : current + 1;
}

/**
 * Equal-jitter exponential backoff for reconnect attempt `attempt` (1-based):
 * half the capped exponential step is fixed, half randomized, so clients
 * dropped by the same server blip don't all retry in lockstep (thundering
 * herd). `random` is injectable for deterministic tests.
 */
export function reconnectDelayMs(attempt: number, random: number = Math.random()): number {
  const base = Math.min(BASE_RECONNECT_MS * 2 ** (attempt - 1), MAX_RECONNECT_MS);
  return base / 2 + random * (base / 2);
}

export function reconnectExhausted(attempt: number): boolean {
  return attempt > MAX_RECONNECT_ATTEMPTS;
}

export function heartbeatExpired(lastPongAt: number, now: number): boolean {
  return now - lastPongAt > PONG_TIMEOUT_MS;
}
