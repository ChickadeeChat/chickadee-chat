/**
 * Client-only, never on the wire. Lives in shared because all three desktop
 * layers handle it: main owns the file, preload types the bridge, and the
 * renderer maps it to and from its own `ChatMessage`.
 */
import type { DiceRoll } from './dice';
import type { ChatImageMeta } from './sanitize';

/** Prefixes a whisper thread's log key; a room id is a [a-z0-9-] slug, so it cannot collide. */
export const WHISPER_LOG_PREFIX = '~w:';

export interface StoredChatMessage {
  /** Minted by the sender, or by the server when none arrived. */
  id: string;
  /** The key live name/color/avatar are resolved by. */
  userId: string;
  /** A FALLBACK only: the live name wins while that user is present, so a rename applies to old messages too. */
  senderName: string;
  text: string;
  /** Epoch ms on the RECEIVING device's clock. */
  at: number;
  self: boolean;
  replyTo?: string;
  mentioned?: boolean;
  /** Metadata only: bytes live in the content-addressed chat-image-cache, never here. */
  image?: ChatImageMeta;
  /** A whisper's thread key: its members besides this device's user. */
  thread?: string;
  /** A whisper's preview log: a room id, or the Space log's key. */
  shownIn?: string;
  /** Our own whisper's members it could not reach when sent. */
  undelivered?: string[];
  rev?: number;
  deleted?: true;
  roll?: DiceRoll & { verified?: true };
}
