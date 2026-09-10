import { useEffect, useRef } from 'react';
import type { ClientMessage, ServerMessage, SpaceInfo } from '@chickadee/shared';
import { playCue } from '../lib/sfx';
import { decideSpaceSync, type SpaceModerationPatch } from '../lib/spaceSync';

interface UseSpaceSyncOpts {
  subscribe: (fn: (msg: ServerMessage) => void) => () => void;
  send: (msg: ClientMessage) => void;
  currentSpaceId: string | null;
  currentRoomId: string | null;
  /** The seed is once per CONNECTION, so a reconnect re-arms it. */
  connected: boolean;
  userId: string;
  spaces: SpaceInfo[];
  updateSpaceSettings: (spaceId: string, name: string, customSignalingUrl: string, joinSecret: string) => void;
  updateSpaceOwnerId: (spaceId: string, ownerId: string | null) => void;
  updateSpaceBanner: (spaceId: string, bannerDataUrl: string | null) => void;
  updateSpaceUiAccent: (spaceId: string, uiAccentColor: string | null) => void;
  updateSpaceModeration: (spaceId: string, patch: SpaceModerationPatch) => void;
  /** `null` clears the marker; the reducer decides when, this only performs it. */
  setPendingSpaceName: (spaceId: string, name: string | null) => void;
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
  // VAD edge: `spaces` and the current ids change far more often than the
  // handler does, and re-subscribing would drop messages in the gap.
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
        findSpace: (id) => opts.spaces.find((s) => s.id === id),
        seeded: seededRef.current,
      });

      if (r.cue) playCue(r.cue);
      if (r.rename) {
        const known = opts.spaces.find((s) => s.id === r.rename!.spaceId);
        if (known) {
          opts.updateSpaceSettings(
            r.rename.spaceId,
            r.rename.name,
            known.customSignalingUrl || '',
            known.joinSecret || '',
          );
        }
      }
      if (r.ownerId) opts.updateSpaceOwnerId(r.ownerId.spaceId, r.ownerId.ownerId);
      if (r.banner) opts.updateSpaceBanner(r.banner.spaceId, r.banner.bannerDataUrl);
      if (r.uiAccent) opts.updateSpaceUiAccent(r.uiAccent.spaceId, r.uiAccent.uiAccentColor);
      if (r.moderation) opts.updateSpaceModeration(r.moderation.spaceId, r.moderation.patch);
      if (r.claimOwnership) opts.send({ type: 'claim-ownership' });
      // After the claim, never before: `handleRenameSpace` is owner-gated on the
      // server's `spaceOwners`, which the claim is what repopulates after a
      // restart. One socket and the server's single message loop keep the order.
      if (r.pendingRename) {
        const { spaceId, push } = r.pendingRename;
        if (push !== undefined) {
          opts.send({ type: 'rename-space', spaceId, newSpaceName: push });
        }
        opts.setPendingSpaceName(spaceId, null);
      }
      if (r.seed) {
        const known = opts.spaces.find((s) => s.id === opts.currentSpaceId);
        opts.send({
          type: 'seed-moderation',
          bannedUsers: known?.bannedUsers ?? [],
          locked: known?.locked ?? false,
          fallbackUrls: known?.fallbackSignalingUrls ?? [],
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
