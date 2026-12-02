import { useEffect, useRef, useState } from 'react';
import { isFreshJoinWelcome } from '@chickadee/shared';
import { readCurrentRoom } from '../lib/currentRoom';
import { readPresence } from '../lib/presence';
import { useRemoteMedia } from '../lib/remoteMedia';
import { lockRoom } from '../lib/rooms';
import { REHOME_GRACE_MS } from '../webrtc/meshLogic';
import type { Signaling } from './useSignaling';

/**
 * A server holds a room's lock only for the connection it was set on, so after a re-home to a new server the room we
 * were in is unlocked there. Once the call has reassembled (nobody carried, or the grace passed), a member who may lock it sets it again.
 * Locking sooner would snapshot a half-arrived room and lock out the rest of the same call.
 */
export function useRelock(subscribe: Signaling['subscribe']): void {
  const carriedAny = useRemoteMedia((s) => s.carried.length > 0);
  const pendingRef = useRef<{ room: string; at: number } | null>(null);
  const [armed, setArmed] = useState(0);

  useEffect(
    () =>
      subscribe((msg) => {
        if (msg.type !== 'welcome' || !isFreshJoinWelcome(msg)) return;
        const { status, lockedRooms } = readPresence();
        const room = readCurrentRoom();
        const rehomed = (status === 'reconnecting' || status === 'error') && room !== null && lockedRooms.includes(room);
        pendingRef.current = rehomed ? { room, at: Date.now() } : null;
        if (rehomed) setArmed((n) => n + 1);
      }),
    [subscribe],
  );

  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending) return;
    const relock = (): void => {
      pendingRef.current = null;
      if (readCurrentRoom() === pending.room && !readPresence().lockedRooms.includes(pending.room)) lockRoom(pending.room, true);
    };
    if (!carriedAny) return relock();
    const timer = setTimeout(relock, Math.max(0, pending.at + REHOME_GRACE_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [armed, carriedAny]);
}
