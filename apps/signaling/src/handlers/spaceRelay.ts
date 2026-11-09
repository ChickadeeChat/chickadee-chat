import type { ClientMessage, ServerMessage } from '@chickadee/shared';
import { FILE_OFFER_RATE_LIMIT, FILE_OFFER_RATE_WINDOW_MS, SHARED_FOLDER_RATE_LIMIT, SHARED_FOLDER_RATE_WINDOW_MS } from '../config';
import { bumpRateWindow } from '../logic';
import { send, spaceConnections, switchOn, type Connection } from '../state';

/** Every message addressed `to` one peer anywhere in the Space: the push, its pull and the three other pulls. */
const SPACE_RELAY_TYPES = new Set([
  'file-offer',
  'file-cancel',
  'file-fetch-request',
  'file-fetch-signal',
  'file-fetch-cancel',
  'soundboard-fetch-request',
  'soundboard-fetch-signal',
  'soundboard-fetch-cancel',
  'chat-image-fetch-request',
  'chat-image-fetch-signal',
  'chat-image-fetch-cancel',
  'shared-folder-fetch-request',
  'shared-folder-fetch-signal',
  'shared-folder-fetch-cancel',
  'shared-folder-notice',
] as const satisfies readonly ClientMessage['type'][]);

type SpaceRelayMessage = Extract<ClientMessage, { type: typeof SPACE_RELAY_TYPES extends Set<infer T> ? T : never }>;

export function isSpaceRelay(msg: ClientMessage): msg is SpaceRelayMessage {
  return (SPACE_RELAY_TYPES as Set<string>).has(msg.type);
}

/**
 * The shared-folder family's gates: the owner's switch drops all of it, and
 * requests and notices spend a per-connection window that drops rather than
 * closes. Signals never do, since one link trickles several.
 */
function admitSharedFolder(conn: Connection, type: SpaceRelayMessage['type']): boolean {
  if (switchOn(conn.space, 'sharedFoldersOff')) return false;
  if (type !== 'shared-folder-fetch-request' && type !== 'shared-folder-notice') return true;
  const rate = bumpRateWindow(conn.sharedFolderRate, Date.now(), SHARED_FOLDER_RATE_LIMIT, SHARED_FOLDER_RATE_WINDOW_MS);
  conn.sharedFolderRate = rate.window;
  return !rate.limited;
}

/**
 * Looks the target up by session id in the whole Space, so it reaches a peer in
 * any room, and stamps `from`. Stateless: the server tracks no transfer. A
 * spread relays nothing extra, since parse built `msg` fresh from its row.
 */
export function relaySpaceMessage(conn: Connection, msg: SpaceRelayMessage): void {
  if (msg.type.startsWith('shared-folder-') && !admitSharedFolder(conn, msg.type)) return;
  if (msg.to === conn.peer.id) return;
  const target = spaceConnections.get(conn.space)?.get(msg.to);
  if (!target) return;
  if (msg.type === 'file-offer') {
    const rate = bumpRateWindow(conn.fileOfferRate, Date.now(), FILE_OFFER_RATE_LIMIT, FILE_OFFER_RATE_WINDOW_MS);
    conn.fileOfferRate = rate.window;
    if (rate.limited) return;
  }
  const { to: _to, type, ...body } = msg;
  send(target.socket, { type, from: conn.peer.id, ...body } as ServerMessage);
}
