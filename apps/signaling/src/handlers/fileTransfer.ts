import {
  MAX_FILE_REASON_LEN,
  clampString,
  sanitizeFileOfferFiles,
  sanitizeFileOfferMeta,
  type ClientMessage,
} from '@chickadee/shared';
import { send, type Connection } from '../state';
import { resolveRelayTarget } from './relayTarget';

type FileRelayMessage = Extract<
  ClientMessage,
  { type: 'file-offer' | 'file-answer' | 'file-signal' | 'file-cancel' }
>;

/**
 * Stateless — the server never tracks transfers, it stamps `from` and forwards.
 * `file-signal` payloads are relayed verbatim and never inspected.
 */
export function relayFileMessage(conn: Connection, msg: FileRelayMessage): void {
  const resolved = resolveRelayTarget(conn, msg.to, msg.transferId);
  if (!resolved) return;
  const { target, id: transferId } = resolved;

  switch (msg.type) {
    case 'file-offer': {
      const meta = sanitizeFileOfferMeta(msg.name, msg.size);
      if (!meta) return;
      // One bad entry drops the whole offer rather than shrinking it.
      let files: { name: string; size: number }[] | undefined;
      if (msg.files !== undefined) {
        const sanitized = sanitizeFileOfferFiles(msg.files);
        if (!sanitized) return;
        files = sanitized;
      }
      send(target.socket, {
        type: 'file-offer',
        from: conn.peer.id,
        transferId,
        name: meta.name,
        size: meta.size,
        ...(files ? { files } : {}),
      });
      break;
    }
    case 'file-answer':
      send(target.socket, {
        type: 'file-answer',
        from: conn.peer.id,
        transferId,
        accept: Boolean(msg.accept),
      });
      break;
    case 'file-signal':
      send(target.socket, {
        type: 'file-signal',
        from: conn.peer.id,
        transferId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'file-cancel': {
      const reason = clampString(msg.reason, MAX_FILE_REASON_LEN);
      send(target.socket, {
        type: 'file-cancel',
        from: conn.peer.id,
        transferId,
        ...(reason ? { reason } : {}),
      });
      break;
    }
  }
}
