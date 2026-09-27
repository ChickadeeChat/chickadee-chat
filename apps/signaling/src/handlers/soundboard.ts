import type { ClientMessage, SoundboardTriggerSource } from '@chickadee/shared';
import { SOUNDBOARD_RATE_LIMIT, SOUNDBOARD_RATE_WINDOW_MS } from '../config';
import { bumpRateWindow } from '../logic';
import { broadcast, isRoomFeatureOff, send, soundboardMutes, type Connection } from '../state';
import { resolveSpaceTarget } from './relayTarget';

/**
 * Gate order is deliberate: the room's switch and the per-user mute are cheap
 * lookups and the broadest, so they answer first. The rate window runs LAST so it only ever
 * charges a trigger that would otherwise have been relayed — charged earlier, a
 * muted user could exhaust their own budget against nothing.
 */
export function handleSoundboardTrigger(conn: Connection, source: SoundboardTriggerSource, clipId: string): void {
  if (!conn.room) return;
  if (isRoomFeatureOff(conn, 'soundboard')) return;
  if (soundboardMutes.has(`${conn.room}:${conn.peer.userId}`)) return;

  const rate = bumpRateWindow(conn.soundboardRate, Date.now(), SOUNDBOARD_RATE_LIMIT, SOUNDBOARD_RATE_WINDOW_MS);
  conn.soundboardRate = rate.window;
  if (rate.limited) return;

  broadcast(conn.room, { type: 'soundboard-trigger', from: conn.peer.id, source, clipId }, conn.peer.id);
}

type SoundboardFetchMessage = Extract<
  ClientMessage,
  { type: 'soundboard-fetch-request' | 'soundboard-fetch-signal' | 'soundboard-fetch-cancel' }
>;

/** Same shape as `relayFileMessage`: space-scoped and stateless. */
export function relaySoundboardFetchMessage(conn: Connection, msg: SoundboardFetchMessage): void {
  const target = resolveSpaceTarget(conn, msg.to);
  if (!target) return;

  switch (msg.type) {
    case 'soundboard-fetch-request':
      send(target.socket, { type: 'soundboard-fetch-request', from: conn.peer.id, requestId: msg.requestId, hashes: msg.hashes });
      break;
    case 'soundboard-fetch-signal':
      send(target.socket, {
        type: 'soundboard-fetch-signal',
        from: conn.peer.id,
        requestId: msg.requestId,
        sdp: msg.sdp,
        candidate: msg.candidate,
      });
      break;
    case 'soundboard-fetch-cancel':
      send(target.socket, { type: 'soundboard-fetch-cancel', from: conn.peer.id, requestId: msg.requestId, reason: msg.reason });
      break;
  }
}
