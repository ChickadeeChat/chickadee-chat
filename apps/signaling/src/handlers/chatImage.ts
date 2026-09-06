import {
  MAX_CHAT_IMAGE_FETCH_HASHES,
  MAX_FILE_REASON_LEN,
  clampString,
  sanitizeContentHashes,
  type ClientMessage,
} from '@chickadee/shared';
import { send, type Connection } from '../state';
import { resolveRelayTarget } from './relayTarget';

type ChatImageFetchMessage = Extract<
  ClientMessage,
  { type: 'chat-image-fetch-request' | 'chat-image-fetch-signal' | 'chat-image-fetch-cancel' }
>;

/** Same shape as `relaySoundboardFetchMessage`: space-scoped, stateless, `-signal` payloads relayed verbatim. */
export function relayChatImageFetchMessage(conn: Connection, msg: ChatImageFetchMessage): void {
  const resolved = resolveRelayTarget(conn, msg.to, msg.requestId);
  if (!resolved) return;
  const { target, id: requestId } = resolved;

  switch (msg.type) {
    case 'chat-image-fetch-request': {
      const hashes = sanitizeContentHashes(msg.hashes, MAX_CHAT_IMAGE_FETCH_HASHES);
      if (hashes.length === 0) return;
      send(target.socket, { type: 'chat-image-fetch-request', from: conn.peer.id, requestId, hashes });
      break;
    }
    case 'chat-image-fetch-signal':
      send(target.socket, {
        type: 'chat-image-fetch-signal',
        from: conn.peer.id,
        requestId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'chat-image-fetch-cancel': {
      const reason = clampString(msg.reason, MAX_FILE_REASON_LEN);
      send(target.socket, {
        type: 'chat-image-fetch-cancel',
        from: conn.peer.id,
        requestId,
        ...(reason ? { reason } : {}),
      });
      break;
    }
  }
}
