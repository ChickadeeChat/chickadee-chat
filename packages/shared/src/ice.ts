/** ICE server defaults shared by main (buildConfig) and the renderer fallback. */

/**
 * Two independent anycast providers, so one provider's outage or rate-limit
 * can't sink candidate gathering. Candidates trickle, so extra servers never
 * delay the first offer — but each adds parallel binding chatter per
 * negotiation, so keep the list short.
 *
 * The third (port 443) is a single community operator, not an anycast provider:
 * it only helps candidate-gathering survive networks that block arbitrary UDP
 * ports, and only for that step — the media itself then negotiates arbitrary
 * high UDP ports those same networks typically block. It does nothing for
 * mid-call drops. Re-verify reachability before relying on it; public STUN
 * endpoints disappear without notice.
 */
export const STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.nextcloud.com:443' },
];

/**
 * STUN-only by design: the app is pure P2P, and the old free public TURN default
 * (OpenRelay) is defunct — every connection paid for 3 doomed relay allocations
 * per negotiation. Don't reintroduce a public TURN default; self-hosted TURN is
 * configurable via the CHICKADEE_TURN_* env vars (README, "Play over the internet").
 */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [...STUN_SERVERS];
