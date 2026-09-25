import { useEffect, useRef } from 'react';
import type { NonMirrorMessage, ServerMessage } from '@chickadee/shared';
import { playCue } from '../lib/sfx';
import { patchSpace, readSpace } from '../lib/spaceRecord';
import { decideSpaceSync } from '../lib/spaceSync';

interface UseSpaceSyncOpts {
  subscribe: (fn: (msg: ServerMessage) => void) => () => void;
  send: (msg: NonMirrorMessage) => void;
  currentSpaceId: string | null;
  currentRoomId: string | null;
  /** The seed is once per CONNECTION, so a reconnect re-arms it. */
  connected: boolean;
  userId: string;
  leaveRoom: () => void;
  setModNotice: (notice: string) => void;
}

/**
 * Keeps the local Space record in step with the server: renames, ownership,
 * banner, UI accent and the moderation mirror every member persists.
 *
 * Every decision is in the pure `lib/spaceSync.ts`; this owns only the
 * subscription, the seed's once-per-connection ref, and the calls out.
 */
export function useSpaceSync(o: UseSpaceSyncOpts): void {
  // Read through a ref so the subscription survives a room switch or a peer's
  // VAD edge: the current ids change far more often than the handler does, and
  // re-subscribing would drop messages in the gap.
  const optsRef = useRef(o);
  optsRef.current = o;

  const seededRef = useRef(false);
  useEffect(() => {
    if (!o.connected) seededRef.current = false;
  }, [o.connected]);

  useEffect(() => {
    return o.subscribe((msg) => {
      const opts = optsRef.current;
      const r = decideSpaceSync(msg, {
        currentSpaceId: opts.currentSpaceId,
        currentRoomId: opts.currentRoomId,
        userId: opts.userId,
        findSpace: readSpace,
        seeded: seededRef.current,
      });

      if (r.cue) playCue(r.cue);
      if (r.rename) patchSpace(r.rename.spaceId, { name: r.rename.name });
      if (r.ownerId) patchSpace(r.ownerId.spaceId, { ownerId: r.ownerId.ownerId });
      if (r.banner) patchSpace(r.banner.spaceId, { bannerDataUrl: r.banner.bannerDataUrl });
      if (r.uiAccent) patchSpace(r.uiAccent.spaceId, { uiAccentColor: r.uiAccent.uiAccentColor });
      if (r.moderation) patchSpace(r.moderation.spaceId, r.moderation.patch);
      if (r.pendingRename) {
        const { spaceId, push } = r.pendingRename;
        if (push !== undefined) {
          opts.send({ type: 'rename-space', spaceId, newSpaceName: push });
        }
        patchSpace(spaceId, { pendingName: undefined });
      }
      if (r.seed) {
        const known = readSpace(opts.currentSpaceId);
        opts.send({
          type: 'seed-moderation',
          bannedUsers: known?.bannedUsers ?? [],
          locked: known?.locked ?? false,
          fallbackUrls: known?.fallbackSignalingUrls ?? [],
          sharedFoldersOff: known?.sharedFoldersOff ?? false,
          spaceName: known?.name,
        });
        seededRef.current = true;
      }
      if (r.roomKickNotice) {
        opts.leaveRoom();
        opts.setModNotice(r.roomKickNotice);
      }
    });
  }, [o.subscribe]);
}
