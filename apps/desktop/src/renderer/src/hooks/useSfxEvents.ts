import { useEffect, useRef } from 'react';
import { playCue } from '../lib/sfx';
import {
  POST_SPACE_CHANGE_SUPPRESS_MS,
  decideLocalRoomCue,
  decideLocalSpaceCue,
  decideMuteCue,
  decideScreenShareCue,
  decideSpotlightCue,
  decideTransmitCue,
} from '../lib/sfxTriggers';

interface UseSfxEventsOpts {
  currentSpaceId: string | null;
  currentRoomId: string | null;
  /** Raw mic-enabled state — drives the transmission SFX (VAD gate / PTT key). */
  micEnabled: boolean;
  /**
   * User-intent mic state (what the Mute button reflects).
   * In voice mode this is `!voiceMuted`; in open/PTT it equals micEnabled.
   * Changes only on deliberate mute actions, not on VAD gate transitions.
   */
  micButtonOn: boolean;
  inputMode: 'voice' | 'ptt';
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
  micEnabled,
  micButtonOn,
  inputMode,
  inRoom,
  sharingIds,
  spotlightHolderId,
  spotlightKind,
}: UseSfxEventsOpts): void {
  const prevSpaceIdRef = useRef<string | null>(currentSpaceId);
  const spaceInitializedRef = useRef(false);
  const lastSpaceChangeRef = useRef<number>(0);
  const prevRoomIdRef = useRef<string | null>(null);
  const prevMicButtonOnRef = useRef<boolean | null>(null);
  const prevMicEnabledRef = useRef<boolean | null>(null);
  const prevSharingIdsRef = useRef<string>('');
  const prevSpotlightRef = useRef<{ holderId: string | null; kind: 'screen' | 'camera' | null }>({
    holderId: null,
    kind: null,
  });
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
  // departures are usePresenceEvents' job — see decideLocalRoomCue's note.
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

  // Mute/unmute sound — watches micButtonOn (user intent), in a room or not:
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

  // Transmission sound — watches micEnabled in gated modes (VAD open/close, PTT key).
  useEffect(() => {
    const prev = prevMicEnabledRef.current;
    prevMicEnabledRef.current = micEnabled;
    if (prev === null || micEnabled === prev) return;

    const cue = decideTransmitCue(micEnabled, {
      inRoom,
      inputMode,
      micButtonOn,
      msSinceRoomChange: Date.now() - lastRoomChangeRef.current,
    });
    if (cue) playCue(cue);
  }, [micEnabled, inRoom, inputMode, micButtonOn]);

  // Screen-share start/stop — self or any peer in the room.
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
    });
    if (cue) playCue(cue);
    prevSpotlightRef.current = { holderId: spotlightHolderId, kind: spotlightKind };
  }, [spotlightHolderId, spotlightKind]);
}
