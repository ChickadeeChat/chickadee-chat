import type { SoundboardTriggerSource } from '@chickadee/shared';
import { SOUNDBOARD_RATE_LIMIT, SOUNDBOARD_RATE_WINDOW_MS, SOUNDBOARD_STOP_RATE_LIMIT } from '../config';
import { bumpRateWindow } from '../logic';
import { broadcast, isRoomFeatureOff, soundboardMutes, type Connection } from '../state';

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

/** No mute gate: a stop only ever makes the room quieter, so a muted user may still silence what is playing. */
export function handleSoundboardStop(conn: Connection): void {
  if (!conn.room) return;
  if (isRoomFeatureOff(conn, 'soundboard')) return;

  const rate = bumpRateWindow(conn.soundboardStopRate, Date.now(), SOUNDBOARD_STOP_RATE_LIMIT, SOUNDBOARD_RATE_WINDOW_MS);
  conn.soundboardStopRate = rate.window;
  if (rate.limited) return;

  broadcast(conn.room, { type: 'soundboard-stop', from: conn.peer.id }, conn.peer.id);
}
