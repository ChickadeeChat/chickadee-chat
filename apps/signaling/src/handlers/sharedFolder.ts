import {
  MAX_FILE_REASON_LEN,
  clampString,
  sanitizeSharedFolderFiles,
  sanitizeSharedFolderRev,
  type ClientMessage,
} from '@chickadee/shared';
import { SHARED_FOLDER_RATE_LIMIT, SHARED_FOLDER_RATE_WINDOW_MS } from '../config';
import { bumpRateWindow } from '../logic';
import { send, spaceSharedFoldersOff, type Connection } from '../state';
import { resolveRelayTarget, resolveSpaceTarget } from './relayTarget';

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

  if (msg.type === 'shared-folder-notice') {
    const target = resolveSpaceTarget(conn, msg.to);
    if (target) send(target.socket, { type: 'shared-folder-notice', from: conn.peer.id, shared: msg.shared === true });
    return;
  }

  const resolved = resolveRelayTarget(conn, msg.to, msg.requestId);
  if (!resolved) return;
  const { target, id: requestId } = resolved;

  switch (msg.type) {
    case 'shared-folder-fetch-request': {
      const rev = sanitizeSharedFolderRev(msg.rev);
      if (msg.files === undefined) {
        send(target.socket, { type: 'shared-folder-fetch-request', from: conn.peer.id, requestId, ...(rev ? { rev } : {}) });
        return;
      }
      const files = sanitizeSharedFolderFiles(msg.files);
      if (!files) return;
      send(target.socket, { type: 'shared-folder-fetch-request', from: conn.peer.id, requestId, files });
      break;
    }
    case 'shared-folder-fetch-signal':
      send(target.socket, {
        type: 'shared-folder-fetch-signal',
        from: conn.peer.id,
        requestId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'shared-folder-fetch-cancel': {
      const reason = clampString(msg.reason, MAX_FILE_REASON_LEN);
      send(target.socket, {
        type: 'shared-folder-fetch-cancel',
        from: conn.peer.id,
        requestId,
        ...(reason ? { reason } : {}),
      });
      break;
    }
  }
}
