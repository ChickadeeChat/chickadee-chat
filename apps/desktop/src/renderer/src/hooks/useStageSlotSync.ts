import { Presentation } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { MessageListener } from './useSignaling';
import { stopScreenShare, useLocalCapture } from '../lib/localCapture';
import { readPresence } from '../lib/presence';
import { claimStage, dropStageIntent, dropTakeover, offerTakeover, readStageIntent, unspotlight } from '../lib/stageSlot';
import { showToast } from '../lib/toasts';
import { useCurrentRoom } from './useCurrentRoom';
import { usePresence } from './usePresence';
import { SOMEONE } from '../lib/peerBoxes';

// Client side of the server-arbitrated single stage slot: auto-claim on screen
// share, being taken over, the take-over offer on a busy claim, and the
// reconnect re-claim. Only the stage renders a screen, so a share that loses the
// stage, or never gets it, is stopped rather than left running unseen.
export function useStageSlotSync(subscribe: (listener: MessageListener) => () => void): void {
  const status = usePresence((s) => s.status);
  const selfId = usePresence((s) => s.selfId);
  const spotlightHolderId = usePresence((s) => s.spotlightHolderId);
  const currentRoomId = useCurrentRoom();
  const sharingScreen = useLocalCapture((s) => s.screen != null);
  const cameraEnabled = useLocalCapture((s) => s.camera != null);

  const holderName = (holderId: string): string =>
    readPresence().peers.find((p) => p.id === holderId)?.displayName ?? SOMEONE;

  // Auto-claim the single room stage when a screen share starts (a thumbnail-sized
  // screen is unreadable); release it when the share stops if we still held it.
  const prevSharingRef = useRef(false);
  useEffect(() => {
    const was = prevSharingRef.current;
    prevSharingRef.current = sharingScreen;
    if (sharingScreen && !was) {
      claimStage('screen');
    } else if (!sharingScreen && was) {
      dropTakeover('screen');
      if (readStageIntent() === 'screen') unspotlight();
    }
  }, [sharingScreen]);

  // Turning the camera off while it holds the stage frees the stage.
  const prevCamStageRef = useRef(false);
  useEffect(() => {
    const was = prevCamStageRef.current;
    prevCamStageRef.current = cameraEnabled;
    if (!cameraEnabled && was) {
      dropTakeover('camera');
      if (readStageIntent() === 'camera') unspotlight();
    }
  }, [cameraEnabled]);

  // A room switch delivers the new room's holder in a welcome, which is no
  // take-over; declared above the effect below so it resets first.
  const prevHolderRef = useRef<string | null>(null);
  useEffect(() => {
    prevHolderRef.current = null;
  }, [currentRoomId]);

  // If someone else holds/took the stage, drop our own desire to hold it; if it
  // was ours, we were taken over. A reconnect's welcome (a new selfId) naming
  // someone else is neither: they took the slot the server freed with our old
  // session, so the intent stays for the re-claim below, whose busy answer offers
  // the take-over, rather than a share running on unseen.
  const prevSelfRef = useRef<string | null>(null);
  useEffect(() => {
    const wasOurs = selfId != null && prevHolderRef.current === selfId;
    const reconnected = prevSelfRef.current !== null && selfId !== prevSelfRef.current;
    prevHolderRef.current = spotlightHolderId;
    prevSelfRef.current = selfId;
    if (spotlightHolderId != null && spotlightHolderId !== selfId && !reconnected) {
      const lostKind = readStageIntent();
      dropStageIntent();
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
        offerTakeover(holderName(msg.holderId));
      }
    });
  }, [subscribe]);

  // Re-claim the stage after a reconnect (new selfId) or room switch, which clears
  // the server-side slot but not our local capture. No-op unless we still intend to hold it.
  useEffect(() => {
    const intent = readStageIntent();
    if (status === 'connected' && currentRoomId && intent) claimStage(intent);
  }, [selfId, currentRoomId, status]);
}
