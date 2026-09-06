import {
  MAX_FILE_REASON_LEN,
  MAX_ID_LEN,
  clampString,
  sanitizeContentHashes,
  sanitizeSoundboardTriggerSource,
  type ClientMessage,
} from '@chickadee/shared';
import { broadcast, send, type Connection } from '../state';
import { resolveRelayTarget } from './relayTarget';

export function handleSoundboardTrigger(conn: Connection, source: unknown, clipId: unknown): void {
  const safeSource = sanitizeSoundboardTriggerSource(source);
  const safeClipId = clampString(clipId, MAX_ID_LEN);
  if (!safeSource || !safeClipId) return;
  broadcast(
    conn.room,
    { type: 'soundboard-trigger', from: conn.peer.id, source: safeSource, clipId: safeClipId },
    conn.peer.id,
  );
}

type SoundboardFetchMessage = Extract<
  ClientMessage,
  { type: 'soundboard-fetch-request' | 'soundboard-fetch-signal' | 'soundboard-fetch-cancel' }
>;

/** Same shape as `relayFileMessage`: space-scoped, stateless, `-signal` payloads relayed verbatim. */
export function relaySoundboardFetchMessage(conn: Connection, msg: SoundboardFetchMessage): void {
  const resolved = resolveRelayTarget(conn, msg.to, msg.requestId);
  if (!resolved) return;
  const { target, id: requestId } = resolved;

  switch (msg.type) {
    case 'soundboard-fetch-request': {
      const hashes = sanitizeContentHashes(msg.hashes);
      if (hashes.length === 0) return;
      send(target.socket, { type: 'soundboard-fetch-request', from: conn.peer.id, requestId, hashes });
      break;
    }
    case 'soundboard-fetch-signal':
      send(target.socket, {
        type: 'soundboard-fetch-signal',
        from: conn.peer.id,
        requestId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'soundboard-fetch-cancel': {
      const reason = clampString(msg.reason, MAX_FILE_REASON_LEN);
      send(target.socket, {
        type: 'soundboard-fetch-cancel',
        from: conn.peer.id,
        requestId,
        ...(reason ? { reason } : {}),
      });
      break;
    }
  }
}
