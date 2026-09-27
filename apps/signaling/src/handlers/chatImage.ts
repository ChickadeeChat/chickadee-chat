import type { ClientMessage } from '@chickadee/shared';
import { send, type Connection } from '../state';
import { resolveSpaceTarget } from './relayTarget';

type ChatImageFetchMessage = Extract<
  ClientMessage,
  { type: 'chat-image-fetch-request' | 'chat-image-fetch-signal' | 'chat-image-fetch-cancel' }
>;

/** Same shape as `relaySoundboardFetchMessage`: space-scoped and stateless. */
export function relayChatImageFetchMessage(conn: Connection, msg: ChatImageFetchMessage): void {
  const target = resolveSpaceTarget(conn, msg.to);
  if (!target) return;

  switch (msg.type) {
    case 'chat-image-fetch-request':
      send(target.socket, { type: 'chat-image-fetch-request', from: conn.peer.id, requestId: msg.requestId, hashes: msg.hashes });
      break;
    case 'chat-image-fetch-signal':
      send(target.socket, {
        type: 'chat-image-fetch-signal',
        from: conn.peer.id,
        requestId: msg.requestId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'chat-image-fetch-cancel':
      send(target.socket, { type: 'chat-image-fetch-cancel', from: conn.peer.id, requestId: msg.requestId, reason: msg.reason });
      break;
  }
}
