import type { ClientMessage } from '@chickadee/shared';
import { send, type Connection } from '../state';
import { resolveSpaceTarget } from './relayTarget';

type FileRelayMessage = Extract<ClientMessage, { type: 'file-offer' | 'file-cancel' }>;

type FileFetchMessage = Extract<
  ClientMessage,
  { type: 'file-fetch-request' | 'file-fetch-signal' | 'file-fetch-cancel' }
>;

/** Stateless — the server never tracks transfers, it stamps `from` and forwards. */
export function relayFileMessage(conn: Connection, msg: FileRelayMessage): void {
  const target = resolveSpaceTarget(conn, msg.to);
  if (!target) return;

  switch (msg.type) {
    case 'file-offer':
      send(target.socket, {
        type: 'file-offer',
        from: conn.peer.id,
        transferId: msg.transferId,
        name: msg.name,
        size: msg.size,
        files: msg.files,
      });
      break;
    case 'file-cancel':
      send(target.socket, { type: 'file-cancel', from: conn.peer.id, transferId: msg.transferId, reason: msg.reason });
      break;
  }
}

/** The pull that carries an accepted push: `relayChatImageFetchMessage`'s shape, its request naming the offer. */
export function relayFileFetchMessage(conn: Connection, msg: FileFetchMessage): void {
  const target = resolveSpaceTarget(conn, msg.to);
  if (!target) return;

  switch (msg.type) {
    case 'file-fetch-request':
      send(target.socket, { type: 'file-fetch-request', from: conn.peer.id, requestId: msg.requestId, transferId: msg.transferId });
      break;
    case 'file-fetch-signal':
      send(target.socket, {
        type: 'file-fetch-signal',
        from: conn.peer.id,
        requestId: msg.requestId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'file-fetch-cancel':
      send(target.socket, { type: 'file-fetch-cancel', from: conn.peer.id, requestId: msg.requestId, reason: msg.reason });
      break;
  }
}
