import { useEffect, useRef } from 'react';
import { playCue } from '../lib/sfx';
import { readSetting } from '../lib/settings';
import { readMicTransmitting, subscribeTransmitting } from '../lib/transmit';
import { usePresence } from './usePresence';
import type { SignalingState } from './useSignaling';
import { useSetting } from './useSetting';
import {
  POST_SPACE_CHANGE_SUPPRESS_MS,
  decideLocalRoomCue,
  decideLocalSpaceCue,
  decideMuteCue,
  decidePeerCameraCue,
  decideScreenShareCue,
  decideSpotlightCue,
  decideTransmitCue,
} from '../lib/sfxTriggers';

interface UseSfxEventsOpts {
  currentSpaceId: string | null;
  currentRoomId: string | null;
  /**
   * User-intent mic state (what the Mute button reflects).
   * Changes only on deliberate mute actions, not on gate edges.
   */
  micButtonOn: boolean;
  /** The voice gate's `readMuted`: the intent at the moment a gate edge lands. */
  readMuted: () => boolean;
  inRoom: boolean;
  /** Comma-joined sorted ids (peers + a self sentinel) currently sharing their screen. */
  sharingIds: string;
  spotlightHolderId: string | null;
  spotlightKind: 'screen' | 'camera' | null;
}

/**
 * Plays the event-driven SFX cues. All decisions (which cue, and the settle/
 * coalesce/post-room-change suppression windows) live in the pure, unit-tested
 * lib/sfxTriggers; this hook only tracks previous values and timestamps.
 */
export function useSfxEvents({
  currentSpaceId,
  currentRoomId,
  micButtonOn,
  readMuted,
  inRoom,
  sharingIds,
  spotlightHolderId,
  spotlightKind,
}: UseSfxEventsOpts): void {
  const [inputMode] = useSetting('inputMode');
  const prevSpaceIdRef = useRef<string | null>(currentSpaceId);
  const spaceInitializedRef = useRef(false);
  const lastSpaceChangeRef = useRef<number>(0);
  const prevRoomIdRef = useRef<string | null>(null);
  const prevMicButtonOnRef = useRef<boolean | null>(null);
  const inRoomRef = useRef(inRoom);
  inRoomRef.current = inRoom;
  const prevSharingIdsRef = useRef<string>('');
  const prevSpotlightRef = useRef<{ holderId: string | null; kind: 'screen' | 'camera' | null }>({
    holderId: null,
    kind: null,
  });
  const formerCameraHolderRef = useRef<{ id: string | null; at: number }>({ id: null, at: 0 });
  const peerCameras = usePresence(peerCameraKey);
  const prevPeerCamerasRef = useRef(peerCameras);
  // Timestamp of the last local room change (join / leave / switch); gates the
  // post-room-change mute/transmit suppression below. usePresenceEvents keeps
  // its own copy for the roster-settle window rather than coupling to this one.
  const lastRoomChangeRef = useRef<number>(0);

  // The local user's own Space join/switch/leave sound.
  useEffect(() => {
    const decision = decideLocalSpaceCue({
      spaceId: currentSpaceId,
      prevSpaceId: prevSpaceIdRef.current,
      initialized: spaceInitializedRef.current,
    });
    spaceInitializedRef.current = true;
    if (decision.spaceChanged) lastSpaceChangeRef.current = Date.now();
    if (decision.cue) playCue(decision.cue);
    prevSpaceIdRef.current = currentSpaceId;
  }, [currentSpaceId]);

  // The local user's own room join/leave/switch sound. Peer arrivals and
  // departures are usePresenceEvents' job: see decideLocalRoomCue's note.
  useEffect(() => {
    const suppressRoomLeave = Date.now() - lastSpaceChangeRef.current <= POST_SPACE_CHANGE_SUPPRESS_MS;
    const decision = decideLocalRoomCue({
      roomId: currentRoomId,
      prevRoomId: prevRoomIdRef.current,
      suppressRoomLeave,
    });
    if (decision.roomChanged) lastRoomChangeRef.current = Date.now();
    if (decision.cue) playCue(decision.cue);
    prevRoomIdRef.current = currentRoomId;
  }, [currentRoomId]);

  // Mute/unmute sound: watches micButtonOn (user intent), in a room or not:
  // the sidebar footer's button is how you join pre-muted.
  useEffect(() => {
    const prev = prevMicButtonOnRef.current;
    prevMicButtonOnRef.current = micButtonOn;
    if (prev === null || micButtonOn === prev) return;

    const cue = decideMuteCue(micButtonOn, {
      inputMode,
      msSinceRoomChange: Date.now() - lastRoomChangeRef.current,
    });
    if (cue) playCue(cue);
  }, [micButtonOn, inputMode]);

  // Transmission sound on each gate edge (VAD open/close, PTT key). A listener,
  // so our own speaking edge renders nothing, and it reads its inputs at call
  // time: a mute closes the gate before React renders the new intent.
  // It follows the mic part only, so typed speech plays no cue.
  useEffect(() => {
    let prevMic = readMicTransmitting();
    return subscribeTransmitting(() => {
      const mic = readMicTransmitting();
      if (mic === prevMic) return;
      prevMic = mic;
      const cue = decideTransmitCue(mic, {
        inRoom: inRoomRef.current,
        inputMode: readSetting('inputMode'),
        micButtonOn: !readMuted(),
        msSinceRoomChange: Date.now() - lastRoomChangeRef.current,
      });
      if (cue) playCue(cue);
    });
  }, [readMuted]);

  // Screen-share start/stop: self or any peer in the room.
  useEffect(() => {
    const cue = decideScreenShareCue({
      inRoom,
      sharingIds,
      prevSharingIds: prevSharingIdsRef.current,
      now: Date.now(),
      lastRoomChangeAt: lastRoomChangeRef.current,
    });
    if (cue) playCue(cue);
    prevSharingIdsRef.current = sharingIds;
  }, [sharingIds, inRoom]);

  // Camera-stage spotlight claim/lose.
  useEffect(() => {
    const prev = prevSpotlightRef.current;
    const cue = decideSpotlightCue({
      prevHolderId: prev.holderId,
      prevKind: prev.kind,
      holderId: spotlightHolderId,
      kind: spotlightKind,
      inRoom,
      now: Date.now(),
      lastRoomChangeAt: lastRoomChangeRef.current,
    });
    if (cue) playCue(cue);
    if (prev.kind === 'camera' && prev.holderId !== spotlightHolderId) {
      formerCameraHolderRef.current = { id: prev.holderId, at: Date.now() };
    }
    prevSpotlightRef.current = { holderId: spotlightHolderId, kind: spotlightKind };
  }, [spotlightHolderId, spotlightKind]);

  // A peer in the room turning their camera on or off.
  useEffect(() => {
    const former = formerCameraHolderRef.current;
    const cue = decidePeerCameraCue({
      inRoom,
      cameras: peerCameras,
      prevCameras: prevPeerCamerasRef.current,
      cameraHolderId: spotlightKind === 'camera' ? spotlightHolderId : null,
      formerCameraHolderId: former.id,
      stageChangedAt: former.at,
      now: Date.now(),
      lastRoomChangeAt: lastRoomChangeRef.current,
    });
    if (cue) playCue(cue);
    prevPeerCamerasRef.current = peerCameras;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerCameras]);
}

const peerCameraKey = (s: SignalingState): string =>
  s.peers.map((p) => p.id + (p.cameraOn ? '+' : '-')).sort().join(',');
