/**
 * @chickadee/shared — the contract between the desktop client and the
 * signaling server, split by domain and re-exported flat from this entry so
 * consumers keep importing from '@chickadee/shared':
 *
 *   capacity.ts   room types + the unified 8-cap
 *   text.ts       grapheme-aware text helpers (shared with the renderer)
 *   sanitize.ts   input bounds + sanitizers (security-relevant, unit-tested)
 *   protocol.ts   Peer/Room + the ClientMessage/ServerMessage unions + parsers
 *   settings.ts   PersistedSettings schema + defaults (client-only)
 *   ice.ts        default STUN/TURN sets
 *   signalingEndpoints.ts  signaling failover list: normalize/order/rotate
 *   sfxSlots.ts   the 11 customizable local-SFX slot ids (client-only)
 *   soundboard.ts category/active-clip cap math (client-only, local-cap constants)
 *   soundboardIcons.ts  the pickable clip-icon name allowlist (names only — the
 *                       lucide component map lives in the renderer)
 *   chat.ts       persisted chat-log message shape (client-only)
 */
export * from './capacity';
export * from './text';
export * from './sanitize';
export * from './protocol';
export * from './settings';
export * from './ice';
export * from './signalingEndpoints';
export * from './sfxSlots';
export * from './soundboard';
export * from './soundboardIcons';
export * from './chat';
