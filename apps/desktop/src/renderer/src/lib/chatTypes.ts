import type { ChatImageMeta, DiceRoll } from '@chickadee/shared';

/**
 * The chat message shape, and the identity model that resolves a message's
 * sender to a live name/color/avatar.
 *
 * This lives here rather than in `ChatPanel.tsx` (where it used to) because the
 * hook, the panel, the pure logic modules and the persistence layer all need it
 * because the component importing it back from the hook was an inverted dependency.
 */

/**
 * One message in a room's chat log.
 *
 * Deliberately carries NO color and NO avatar: those are resolved live from the
 * peer list at render (see `ChatIdentity`), so a rename or accent change applies
 * retroactively, and a persisted log doesn't store a copy of every sender's
 * avatar per message. `image` follows the same rule from the other direction:
 * it is the hash that ADDRESSES the pixels, never the pixels.
 */
export interface ChatMessage {
  /**
   * Random, globally unique, and what `replyTo` targets. Minted by the sender,
   * or by the server when a message arrives without a usable `mid`.
   *
   * Deliberately NOT a per-session counter: restored history outlives a session,
   * so a counter restarting at 0 collides with ids already on disk.
   */
  id: string;
  /** Stable sender identity; '' when the peer had already left and couldn't be resolved. */
  userId: string;
  /** Sender's name at receive time: a FALLBACK only; the live name wins when the peer is present. */
  senderName: string;
  text: string;
  /**
   * Epoch ms on the RECEIVER's clock. Deliberately not taken from the wire: a
   * peer-supplied timestamp is untrusted (a future value would pin the message
   * to the bottom forever and break day separators) and there's no clock sync.
   */
  at: number;
  /** Ours. A live line never arrives as ours (a join evicts any other session of our userId); our rolls and replayed lines do, so they set it from userId. */
  self: boolean;
  replyTo?: string;
  /** The local user was @-mentioned. Derived from the text locally, never from the wire. */
  mentioned?: boolean;
  /** Sender's synced TTS voice-category id (for reading the message aloud); '' = system default. */
  voicePreference?: string;
  /**
   * An embedded image, as METADATA only: the bytes live in the
   * content-addressed chat-image-cache and are pulled peer-to-peer. Same
   * reasoning as the no-avatar rule above: a message never carries pixels.
   */
  image?: ChatImageMeta;
  /** A whisper's thread key (`lib/whisper.ts`); absent on Space and room chat. */
  thread?: string;
  /** The log a whisper previews in: a room id or SPACE_CHAT_KEY. Absent, it previews nowhere. */
  shownIn?: string;
  /** Our own whisper's members it could not reach when sent. */
  undelivered?: string[];
  /** Edit count; a revision applies only above it. Absent = never edited. */
  rev?: number;
  /** Deleted by its sender for everyone: kept as a hidden tombstone so a restore or replay cannot bring it back. */
  deleted?: true;
  /** A server roll, immutable; `text` is its plain-text form. `verified`: it arrived over a built-in server. */
  roll?: DiceRoll & { verified?: true };
}

/** A sender's currently-live presentation, resolved from the peer list by `userId`. */
export interface ChatIdentity {
  name: string;
  color: string;
  avatarUrl: string | null;
  /** Authority badge: Space Owner (gold) / Room Moderator (silver) / null. */
  role?: 'owner' | 'moderator' | null;
}

/** The Space channel's saved-history key; room ids are [a-z0-9-] slugs, so it cannot collide with one. */
export const SPACE_CHAT_KEY = '__space__';

export type ChatChannel = 'space' | 'room' | 'whispers';

/** Cap on retained chat history: bounds the JS array and the DOM (rows render 1:1). */
export const MAX_MESSAGES = 400;

/** Reply chips truncate to this many characters. */
export const REPLY_EXCERPT_LEN = 80;

/**
 * A run of messages from one sender collapses into a single header when they
 * land within this window. A constant rather than a setting: it's a typography
 * decision, not a preference, and every extra knob is surface to maintain.
 */
export const CHAT_GROUP_GAP_MS = 5 * 60 * 1000;
