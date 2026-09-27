import type { ClientMessage } from '@chickadee/shared';
import { SHARED_FOLDER_RATE_LIMIT, SHARED_FOLDER_RATE_WINDOW_MS } from '../config';
import { bumpRateWindow } from '../logic';
import { send, spaceSharedFoldersOff, type Connection } from '../state';
import { resolveSpaceTarget } from './relayTarget';

type SharedFolderMessage = Extract<
  ClientMessage,
  {
    type: 'shared-folder-fetch-request' | 'shared-folder-fetch-signal' | 'shared-folder-fetch-cancel' | 'shared-folder-notice';
  }
>;

/**
 * The soundboard fetch relay's shape, behind two gates: the owner's switch
 * drops everything in the Space, and requests and notices spend a
 * per-connection window. Signals never do, since one link trickles several.
 */
export function relaySharedFolderMessage(conn: Connection, msg: SharedFolderMessage): void {
  if (spaceSharedFoldersOff.get(conn.space)) return;
  if (msg.type === 'shared-folder-fetch-request' || msg.type === 'shared-folder-notice') {
    const rate = bumpRateWindow(conn.sharedFolderRate, Date.now(), SHARED_FOLDER_RATE_LIMIT, SHARED_FOLDER_RATE_WINDOW_MS);
    conn.sharedFolderRate = rate.window;
    if (rate.limited) return;
  }

  const target = resolveSpaceTarget(conn, msg.to);
  if (!target) return;

  switch (msg.type) {
    case 'shared-folder-notice':
      send(target.socket, { type: 'shared-folder-notice', from: conn.peer.id, shared: msg.shared });
      break;
    case 'shared-folder-fetch-request':
      send(target.socket, { type: 'shared-folder-fetch-request', from: conn.peer.id, requestId: msg.requestId, rev: msg.rev, files: msg.files });
      break;
    case 'shared-folder-fetch-signal':
      send(target.socket, {
        type: 'shared-folder-fetch-signal',
        from: conn.peer.id,
        requestId: msg.requestId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'shared-folder-fetch-cancel':
      send(target.socket, { type: 'shared-folder-fetch-cancel', from: conn.peer.id, requestId: msg.requestId, reason: msg.reason });
      break;
  }
}
