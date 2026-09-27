import type { WebSocket } from 'ws';
import { parseClientMessage } from '@chickadee/shared';
import type { Connection } from '../state';
import { dispatchClientMessage } from './dispatch';
import { handleJoin } from './room';

/**
 * Test support: one message as the socket listener handles it, raw JSON through
 * parse and on to its handler, so a test can send what a client could.
 */
export function deliver(conn: Connection, raw: object): void {
  const msg = parseClientMessage(JSON.stringify(raw));
  if (msg) dispatchClientMessage(conn, msg);
}

export function deliverJoin(socket: WebSocket, raw: object): Connection | null {
  const msg = parseClientMessage(JSON.stringify(raw));
  return msg?.type === 'join' ? handleJoin(socket, msg) : null;
}
