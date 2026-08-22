/**
 * The persisted chat-log message shape (client-only — never on the wire).
 *
 * It lives in shared, like `SoundboardLibraryClip`, because all three desktop
 * layers handle it: main owns the file, the preload types the bridge, and the
 * renderer maps it to and from its own `ChatMessage`.
 */
export interface StoredChatMessage {
  /** Random unique id, minted by the sender or by the server for a pre-update sender. */
  id: string;
  /** Stable sender identity — the key live name/color/avatar are resolved by. */
  userId: string;
  /**
   * The sender's name when the message arrived. A FALLBACK only: the live name
   * wins whenever that user is currently present, so a rename applies to old
   * messages too.
   */
  senderName: string;
  text: string;
  /** Epoch ms on the receiving device's clock. */
  at: number;
  self: boolean;
  replyTo?: string;
  mentioned?: boolean;
}
