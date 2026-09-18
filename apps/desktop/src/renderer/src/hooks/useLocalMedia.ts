import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PeerId } from '@chickadee/shared';
import { getSharedAudioContext } from '../lib/audioContext';
import { createMicProcessingGraph, isStaleDeviceError } from '../webrtc/mediaConstraints';
import { deriveMediaProfile, type MediaProfile } from '../webrtc/mediaProfile';
import { useAutoClearError } from './useAutoClearError';
import type { PeerLink } from '../webrtc/peerLink';

export interface LocalMediaArgs {
  /** The mesh's live links — a newly-acquired mic is pushed onto every one. */
  linksRef: RefObject<Map<PeerId, PeerLink>>;
  profileRef: RefObject<MediaProfile>;
  /** The camera track, re-attached to senders after a mic device swap. */
  videoTrackRef: RefObject<MediaStreamTrack | null>;
  /** The current mic volume, applied live to the gain node. */
  micVolume: number;
  /** Set once the mesh is torn down, so an in-flight permission prompt is discarded. */
  disposedRef: RefObject<boolean>;
  /** The selected input device turned out to be gone; the caller clears its persisted id. */
  onInputDeviceStaleRef: RefObject<(() => void) | undefined>;
}

export interface LocalMedia {
  localStream: MediaStream | null;
  micEnabled: boolean;
  micError: string | null;
  analyserNode: AnalyserNode | null;
  /** The processed track the mesh adds to every link. */
  localStreamRef: RefObject<MediaStream | null>;
  micEnabledRef: RefObject<boolean>;
  ensureLocalStream: () => Promise<MediaStream | null>;
  /** Start acquiring the mic early (called on Join so the prompt shows promptly). */
  prepareMedia: () => void;
  toggleMic: () => void;
  setMicEnabled: (on: boolean) => void;
  setNoiseSuppression: (on: boolean) => void;
  setEchoCancellation: (on: boolean) => void;
  setAutoGainControl: (on: boolean) => void;
  setInputDevice: (deviceId: string) => void;
  setMicError: (error: string | null) => void;
  /** Stop the mic and drop every node/ref pointing at it (mesh teardown). */
  resetLocalMedia: () => void;
}

/**
 * This device's microphone: acquisition, the Web Audio processing graph, the
 * live constraint setters, and device switching.
 *
 * The processed track is a synthetic MediaStreamDestination output, so it
 * carries none of Chromium's mic DSP — those constraints are applied to the raw
 * device track instead, which is why both streams are held here.
 */
export function useLocalMedia(args: LocalMediaArgs): LocalMedia {
  const { linksRef, profileRef, videoTrackRef, micVolume, disposedRef, onInputDeviceStaleRef } = args;

  const audioContextRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserNodeRef = useRef<AnalyserNode | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);

  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micEnabled, setMicEnabled] = useState(true);
  const [micError, setMicError] = useAutoClearError();

  const localStreamRef = useRef<MediaStream | null>(null);
  const localStreamPromiseRef = useRef<Promise<MediaStream | null> | null>(null);
  const micEnabledRef = useRef(true);
  // Only the newest device switch may go live: an older one landing late would
  // leave its stream running. The stale-device fallback re-enters setInputDevice
  // through its own settings write while its replacement is still pending.
  const switchSeqRef = useRef(0);

  // Auto-recover from the mic track dying unexpectedly mid-call (device
  // unplugged, OS revokes access): clear every ref pointing at the dead
  // stream/promise so a subsequent ensureLocalStream() actually retries
  // getUserMedia instead of reusing dead state, and correctly flips
  // `localStream` back to null so `hasMic` greys out the Mute button instead
  // of leaving it stuck enabled over a dead track. Mirrors the camera/screen
  // `onended` handling (stopCamera/stopScreenShare callers above).
  const handleMicTrackEnded = useCallback(() => {
    if (disposedRef.current) return;
    rawStreamRef.current = null;
    localStreamRef.current = null;
    localStreamPromiseRef.current = null;
    if (gainNodeRef.current) { gainNodeRef.current.disconnect(); gainNodeRef.current = null; }
    if (analyserNodeRef.current) { analyserNodeRef.current.disconnect(); analyserNodeRef.current = null; }
    setAnalyserNode(null);
    setLocalStream(null);
    setMicError('Microphone disconnected.');
  }, []);

  // Acquire a mic stream for `deviceId`, falling back once to the system
  // default device if `deviceId` turns out to be stale (OverconstrainedError/
  // NotFoundError — the previously-selected device vanished) rather than
  // failing outright and getting stuck retrying a dead exact-id constraint
  // forever.
  const acquireMicStream = useCallback(async (deviceId: string): Promise<MediaStream> => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: profileRef.current.micConstraintsFor(deviceId),
        video: false,
      });
    } catch (err) {
      if (deviceId && isStaleDeviceError(err)) {
        profileRef.current = deriveMediaProfile({ ...profileRef.current.settings, inputDeviceId: '' });
        onInputDeviceStaleRef.current?.();
        return navigator.mediaDevices.getUserMedia({
          audio: profileRef.current.micConstraintsFor(''),
          video: false,
        });
      }
      throw err;
    }
  }, []);

  const ensureLocalStream = useCallback((): Promise<MediaStream | null> => {
    if (localStreamPromiseRef.current) return localStreamPromiseRef.current;
    disposedRef.current = false;

    const promise = acquireMicStream(profileRef.current.inputDeviceId)
      .then((stream) => {
        // The call may have ended while the permission prompt was open; if so,
        // stop the freshly-acquired mic instead of leaving it live.
        if (disposedRef.current) {
          for (const track of stream.getTracks()) track.stop();
          return null;
        }

        rawStreamRef.current = stream;
        // Auto-recover if the device is unplugged/revoked mid-call.
        for (const track of stream.getAudioTracks()) track.onended = handleMicTrackEnded;

        const ctx = getSharedAudioContext();
        if (!ctx) {
          // AudioContext unavailable; fall back to raw stream (no volume control or analysis).
          localStreamRef.current = stream;
          setAnalyserNode(null);
          setLocalStream(stream);
          return stream;
        }

        const { gainNode, analyserNode: analyserNodeObj, processedStream } =
          createMicProcessingGraph(ctx, stream, profileRef.current.micVolume);

        audioContextRef.current = ctx;
        gainNodeRef.current = gainNode;
        analyserNodeRef.current = analyserNodeObj;
        localStreamRef.current = processedStream;

        // The processed track is a synthetic Web Audio (MediaStreamDestination) output,
        // so it carries none of Chromium's mic DSP (AEC/NS/AGC) — those are applied (or
        // not) on the raw device track per the user's settings. Only the mute state
        // applies here; calling applyConstraints to "disable" that DSP throws
        // OverconstrainedError on a synthetic track and is a no-op regardless.
        for (const track of processedStream.getAudioTracks()) {
          track.enabled = micEnabledRef.current;
        }
        // Upgrade links created before the mic was ready (listen-only → sending).
        // Audio only — video is managed separately via setLocalVideoTrack.
        for (const link of linksRef.current.values()) {
          if (link.pc.getSenders().length === 0) {
            for (const track of processedStream.getAudioTracks()) link.pc.addTrack(track, processedStream);
          }
        }
        
        setAnalyserNode(analyserNodeObj);
        setLocalStream(processedStream);
        return processedStream;
      })
      .catch((err) => {
        console.error('getUserMedia failed', err);
        setMicError('No microphone available. You are in listen-only mode.');
        setMicEnabled(false);
        micEnabledRef.current = false;
        localStreamRef.current = null;
        setAnalyserNode(null);
        // Don't wedge every future attempt on this one failure — clearing the
        // cached promise means the next prepareMedia()/devicechange retry
        // actually calls getUserMedia again instead of replaying this
        // rejection forever (was previously only reset by a full teardown()).
        localStreamPromiseRef.current = null;
        return null;
      });

    localStreamPromiseRef.current = promise;
    return promise;
  }, [acquireMicStream, handleMicTrackEnded]);

  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = micVolume;
    }
  }, [micVolume]);

  const prepareMedia = useCallback(() => {
    void ensureLocalStream();
  }, [ensureLocalStream]);

  const setMicEnabledExt = useCallback(
    (on: boolean) => {
      const stream = localStreamRef.current;
      if (!stream) return; // listen-only: nothing to toggle
      if (micEnabledRef.current === on) return;
      micEnabledRef.current = on;
      for (const track of stream.getAudioTracks()) track.enabled = on;
      setMicEnabled(on);
      // NOTE: mic-state (mute intent) is broadcast from App.tsx, not here — the
      // VAD/PTT transmit gate calls this on every edge, which would spam the room
      // and flicker remote mute icons. The transmit gate only toggles track.enabled.
    },
    [],
  );

  const toggleMic = useCallback(() => {
    setMicEnabledExt(!micEnabledRef.current);
  }, [setMicEnabledExt]);

  // Apply a device-level audio constraint live to the raw mic track (the
  // processed/destination track ignores these); best-effort, fully applies on
  // the next mic acquisition.
  const applyMicConstraint = useCallback((constraint: MediaTrackConstraints) => {
    const raw = rawStreamRef.current;
    if (!raw) return;
    for (const track of raw.getAudioTracks()) {
      void track.applyConstraints(constraint).catch(() => {
        /* best-effort */
      });
    }
  }, []);

  const setNoiseSuppression = useCallback((on: boolean) => {
    profileRef.current = deriveMediaProfile({ ...profileRef.current.settings, noiseSuppression: on });
    applyMicConstraint({ noiseSuppression: on });
  }, [applyMicConstraint]);

  const setEchoCancellation = useCallback((on: boolean) => {
    profileRef.current = deriveMediaProfile({ ...profileRef.current.settings, echoCancellation: on });
    applyMicConstraint({ echoCancellation: on });
  }, [applyMicConstraint]);

  const setAutoGainControl = useCallback((on: boolean) => {
    profileRef.current = deriveMediaProfile({ ...profileRef.current.settings, autoGainControl: on });
    applyMicConstraint({ autoGainControl: on });
  }, [applyMicConstraint]);

  // Switch the mic input device: acquire a new device stream, rebuild the
  // processing graph, carry over any camera video track, swap the audio track
  // on every live link, then dispose the old device + graph.
  const setInputDevice = useCallback((deviceId: string) => {
    profileRef.current = deriveMediaProfile({ ...profileRef.current.settings, inputDeviceId: deviceId });
    const oldRaw = rawStreamRef.current;
    if (!oldRaw) return; // not yet acquired — applies on next ensureLocalStream
    const seq = ++switchSeqRef.current;
    void (async () => {
      try {
        const newRaw = await acquireMicStream(deviceId);
        if (disposedRef.current || seq !== switchSeqRef.current) {
          for (const t of newRaw.getTracks()) t.stop();
          return;
        }

        const ctx = getSharedAudioContext();
        const videoTrack = videoTrackRef.current;
        const oldProcessed = localStreamRef.current;

        let nextStream: MediaStream;
        if (ctx) {
          const { gainNode, analyserNode: newAnalyser, processedStream } =
            createMicProcessingGraph(ctx, newRaw, profileRef.current.micVolume);
          if (gainNodeRef.current) gainNodeRef.current.disconnect();
          if (analyserNodeRef.current) analyserNodeRef.current.disconnect();
          gainNodeRef.current = gainNode;
          analyserNodeRef.current = newAnalyser;
          setAnalyserNode(newAnalyser);
          nextStream = processedStream;
          // (Synthetic MediaStreamDestination track — no Chromium mic DSP to disable;
          // mute state is applied to nextStream below.)
        } else {
          setAnalyserNode(null);
          nextStream = newRaw;
        }

        if (videoTrack) nextStream.addTrack(videoTrack);
        for (const track of nextStream.getAudioTracks()) track.enabled = micEnabledRef.current;
        // Auto-recover if this (possibly fallen-back-to-default) device is
        // later unplugged/revoked mid-call.
        for (const track of newRaw.getAudioTracks()) track.onended = handleMicTrackEnded;

        for (const link of linksRef.current.values()) {
          if (link.pc.getSenders().length === 0) {
            for (const track of nextStream.getAudioTracks()) link.pc.addTrack(track, nextStream);
          } else {
            for (const track of nextStream.getAudioTracks()) link.setLocalAudioTrack(track, nextStream);
          }
        }

        // Clear the old track's onended first — stop() shouldn't fire it per
        // spec, but this swap is intentional either way, not a failure.
        for (const t of oldRaw.getTracks()) { t.onended = null; t.stop(); }
        if (oldProcessed && oldProcessed !== newRaw) {
          for (const t of oldProcessed.getAudioTracks()) t.stop();
        }

        rawStreamRef.current = newRaw;
        localStreamRef.current = nextStream;
        localStreamPromiseRef.current = Promise.resolve(nextStream);
        setLocalStream(nextStream);
      } catch (err) {
        if (seq !== switchSeqRef.current) return;
        console.error('input device switch failed', err);
        setMicError('Could not switch microphone. Check the device is still connected.');
      }
    })();
  }, [acquireMicStream, handleMicTrackEnded]);

  const resetLocalMedia = useCallback(() => {
    const rawStream = rawStreamRef.current;
    if (rawStream) for (const track of rawStream.getTracks()) track.stop();
    const stream = localStreamRef.current;
    if (stream) for (const track of stream.getTracks()) track.stop();
    // Disconnect mic processing nodes but do not close the shared AudioContext —
    // it is owned by lib/audioContext.ts and shared with sfx.ts across join/leave cycles.
    if (gainNodeRef.current) { gainNodeRef.current.disconnect(); gainNodeRef.current = null; }
    if (analyserNodeRef.current) { analyserNodeRef.current.disconnect(); analyserNodeRef.current = null; }
    audioContextRef.current = null;
    rawStreamRef.current = null;
    localStreamRef.current = null;
    localStreamPromiseRef.current = null;
    micEnabledRef.current = true;
    setAnalyserNode(null);
    setLocalStream(null);
    setMicEnabled(true);
    setMicError(null);
  }, [setMicError]);

  return {
    localStream,
    micEnabled,
    micError,
    analyserNode,
    localStreamRef,
    micEnabledRef,
    ensureLocalStream,
    prepareMedia,
    toggleMic,
    setMicEnabled: setMicEnabledExt,
    setNoiseSuppression,
    setEchoCancellation,
    setAutoGainControl,
    setInputDevice,
    setMicError,
    resetLocalMedia,
  };
}
