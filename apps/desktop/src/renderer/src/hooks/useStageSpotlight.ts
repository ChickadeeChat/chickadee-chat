import { Presentation } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MessageListener } from './useSignaling';
import { stopScreenShare, useLocalCapture } from '../lib/localCapture';
import { readPresence } from '../lib/presence';
import { showToast } from '../lib/toasts';
import { usePresence } from './usePresence';

export interface StageSpotlightArgs {
  claimSpotlight: (kind: 'screen' | 'camera', force?: boolean) => void;
  releaseSpotlight: () => void;
  subscribe: (listener: MessageListener) => () => void;
  currentRoomId: string | null;
}

export interface StageSpotlight {
  pendingTakeover: { kind: 'screen' | 'camera'; holderName: string } | null;
  cancelTakeover: () => void;
  confirmTakeover: () => void;
  spotlightCamera: () => void;
  unspotlight: () => void;
}

// Client side of the server-arbitrated single stage slot: claim/release intent,
// auto-claim on screen share, the take-over prompt (both sides of it), and the
// reconnect re-claim. Only the stage renders a screen, so a share that loses the
// stage, or never gets it, is stopped rather than left running unseen.
export function useStageSpotlight(args: StageSpotlightArgs): StageSpotlight {
  const status = usePresence((s) => s.status);
  const selfId = usePresence((s) => s.selfId);
  const spotlightHolderId = usePresence((s) => s.spotlightHolderId);
  const {
    claimSpotlight,
    releaseSpotlight,
    subscribe,
    currentRoomId,
  } = args;
  const sharingScreen = useLocalCapture((s) => s.screen != null);
  const cameraEnabled = useLocalCapture((s) => s.camera != null);

  // Take-over prompt: set when our (non-force) claim lost to the current holder.
  const [pendingTakeover, setPendingTakeover] = useState<{ kind: 'screen' | 'camera'; holderName: string } | null>(null);
  // Our intent to hold the stage (survives a reconnect/room-switch, which clears
  // the server-side slot). Separate from the authoritative holder state.
  const desiredStageKindRef = useRef<'screen' | 'camera' | null>(null);

  const holderName = (holderId: string): string =>
    readPresence().peers.find((p) => p.id === holderId)?.displayName ?? 'Someone';

  const spotlightCamera = useCallback(() => {
    desiredStageKindRef.current = 'camera';
    claimSpotlight('camera');
  }, [claimSpotlight]);

  const unspotlight = useCallback(() => {
    desiredStageKindRef.current = null;
    releaseSpotlight();
  }, [releaseSpotlight]);

  const confirmTakeover = useCallback(() => {
    setPendingTakeover((p) => {
      if (p) {
        desiredStageKindRef.current = p.kind;
        claimSpotlight(p.kind, true);
      }
      return null;
    });
  }, [claimSpotlight]);

  const cancelTakeover = useCallback(() => {
    if (pendingTakeover?.kind === 'screen' && sharingScreen) stopScreenShare();
    setPendingTakeover(null);
  }, [pendingTakeover, sharingScreen]);

  // Auto-claim the single room stage when a screen share starts (a thumbnail-sized
  // screen is unreadable); release it when the share stops if we still held it.
  const prevSharingRef = useRef(false);
  useEffect(() => {
    const was = prevSharingRef.current;
    prevSharingRef.current = sharingScreen;
    if (sharingScreen && !was) {
      desiredStageKindRef.current = 'screen';
      claimSpotlight('screen');
    } else if (!sharingScreen && was && desiredStageKindRef.current === 'screen') {
      desiredStageKindRef.current = null;
      releaseSpotlight();
    }
  }, [sharingScreen, claimSpotlight, releaseSpotlight]);

  // Turning the camera off while it holds the stage frees the stage.
  const prevCamStageRef = useRef(false);
  useEffect(() => {
    const was = prevCamStageRef.current;
    prevCamStageRef.current = cameraEnabled;
    if (!cameraEnabled && was && desiredStageKindRef.current === 'camera') {
      desiredStageKindRef.current = null;
      releaseSpotlight();
    }
  }, [cameraEnabled, releaseSpotlight]);

  // A room switch delivers the new room's holder in a welcome, which is no
  // take-over; declared above the effect below so it resets first.
  const prevHolderRef = useRef<string | null>(null);
  useEffect(() => {
    prevHolderRef.current = null;
  }, [currentRoomId]);

  // If someone else holds/took the stage, drop our own desire to hold it; if it
  // was ours, we were taken over.
  useEffect(() => {
    const wasOurs = selfId != null && prevHolderRef.current === selfId;
    prevHolderRef.current = spotlightHolderId;
    if (spotlightHolderId != null && spotlightHolderId !== selfId) {
      const lostKind = desiredStageKindRef.current;
      desiredStageKindRef.current = null;
      if (wasOurs) {
        if (lostKind === 'screen') stopScreenShare();
        showToast(`${holderName(spotlightHolderId)} took over the stage`, { info: true, ms: 4000, icon: Presentation });
      }
    }
    // Holder changes only: a re-run while someone else holds the stage would
    // clear an intent a take-over prompt is still waiting on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spotlightHolderId, selfId]);

  // A blocked (non-force) claim replies `spotlight-busy` → offer to take over.
  useEffect(() => {
    return subscribe((msg) => {
      if (msg.type === 'spotlight-busy') {
        setPendingTakeover({
          kind: desiredStageKindRef.current ?? 'screen',
          holderName: holderName(msg.holderId),
        });
      }
    });
  }, [subscribe]);

  // Re-claim the stage after a reconnect (new selfId) or room switch, which clears
  // the server-side slot but not our local capture. No-op unless we still intend to hold it.
  useEffect(() => {
    if (status === 'connected' && currentRoomId && desiredStageKindRef.current) {
      claimSpotlight(desiredStageKindRef.current);
    }
  }, [selfId, currentRoomId, status, claimSpotlight]);

  return { pendingTakeover, cancelTakeover, confirmTakeover, spotlightCamera, unspotlight };
}
