import { DoorOpen } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { SPACE_SWITCH_NAMES, isFreshJoinWelcome, type NonMirrorMessage, type ServerMessage } from '@chickadee/shared';
import { leaveRoom, readCurrentRoom } from '../lib/currentRoom';
import { onBackupHost, readPresence } from '../lib/presence';
import { playCue } from '../lib/sfx';
import { endpointsFor, spaceEndpoint } from '../lib/spaces';
import { patchSpace, readSpace } from '../lib/spaceRecord';
import { receiveLedger, syncLedger } from '../lib/spaceLedger';
import { receiveSpaceMove } from '../lib/spaceMove';
import { decideSpaceSync } from '../lib/spaceSync';
import { showToast } from '../lib/toasts';

interface UseSpaceSyncOpts {
  subscribe: (fn: (msg: ServerMessage) => void) => () => void;
  send: (msg: NonMirrorMessage) => void;
  currentSpaceId: string | null;
  /** The seed is once per CONNECTION, so a reconnect re-arms it. */
  connected: boolean;
  userId: string;
}

/**
 * Keeps the local Space record in step with the server: renames, ownership,
 * banner, UI accent, the room list and the moderation mirror every member
 * persists, one record write per message. The owner's move replaces the
 * record (`lib/spaceMove.ts`).
 *
 * Every decision is in the pure `lib/spaceSync.ts`; this owns only the
 * subscription, the seed's once-per-connection ref, and the calls out.
 */
export function useSpaceSync(o: UseSpaceSyncOpts): void {
  // Read through a ref so the subscription survives an App re-render: the
  // current Space id and callbacks change far more often than the
  // handler does, and re-subscribing would drop messages in the gap.
  const optsRef = useRef(o);
  optsRef.current = o;

  const seededRef = useRef(false);
  useEffect(() => {
    if (!o.connected) seededRef.current = false;
  }, [o.connected]);

  useEffect(() => {
    return o.subscribe((msg) => {
      if (msg.type === 'space-moved') return void receiveSpaceMove(msg);
      const opts = optsRef.current;
      const r = decideSpaceSync(msg, {
        currentSpaceId: opts.currentSpaceId,
        // The store, not the last render's copy: a click moves it before the re-render that would refresh the ref.
        currentRoomId: readCurrentRoom(),
        userId: opts.userId,
        findSpace: readSpace,
        seeded: seededRef.current,
        home: endpointsFor(spaceEndpoint(readSpace(opts.currentSpaceId)))[0] ?? '',
        endpoint: readPresence().endpoint,
        onBackupHost: onBackupHost(readPresence()),
      });

      if (r.cue) playCue(r.cue);
      if (r.record) patchSpace(r.record.spaceId, r.record.patch);
      for (const message of r.send ?? []) opts.send(message);
      if (r.seed) {
        const known = readSpace(opts.currentSpaceId);
        opts.send({
          type: 'seed-moderation',
          bannedUsers: known?.bannedUsers ?? [],
          switches: Object.fromEntries(SPACE_SWITCH_NAMES.map((name) => [name, known?.[name] ?? false])),
          fallbackUrls: known?.fallbackSignalingUrls ?? [],
          ...(known?.boxes?.name ? { spaceNameBox: known.boxes.name } : {}),
        });
        seededRef.current = true;
      }
      if (msg.type === 'welcome' && isFreshJoinWelcome(msg) && opts.currentSpaceId) void syncLedger(opts.currentSpaceId, msg.ledger);
      else if (msg.type === 'ledger-state' && msg.spaceId === opts.currentSpaceId) void receiveLedger(msg.spaceId, msg.ledger);
      if (r.roomKickNotice) {
        leaveRoom();
        showToast(r.roomKickNotice, { ms: 4000, icon: DoorOpen });
      }
    });
  }, [o.subscribe]);
}
