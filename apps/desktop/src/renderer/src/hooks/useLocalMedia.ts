import { MicOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { getSharedAudioContext } from '../lib/audioContext';
import { onSettingChange, readSetting, writeSetting } from '../lib/settings';
import { setMicAnalyser } from '../lib/micLevel';
import { writeTransmitting } from '../lib/transmit';
import { createMicProcessingGraph, isStaleDeviceError } from '../webrtc/mediaConstraints';
import { deriveMediaProfile, type MediaProfile } from '../webrtc/mediaProfile';
import { showToast } from '../lib/toasts';
import type { Outbound } from '../webrtc/peerLink';

export interface LocalMediaArgs {
  /** Sends a change to every link. */
  setOutbound: (change: Partial<Outbound>) => void;
  profileRef: RefObject<MediaProfile>;
  /** Set once the mesh is torn down, so an in-flight permission prompt is discarded. */
  disposedRef: RefObject<boolean>;
}

export interface LocalMedia {
  localStream: MediaStream | null;
  /** The last mic acquisition failed or the open mic died; one still pending is not a failure. */
  micFailed: boolean;
  ensureLocalStream: () => Promise<MediaStream | null>;
  /** Opens the mic unless it is open: on entering a room, for Settings, and to retry a failed one. */
  prepareMedia: () => void;
  setMicEnabled: (on: boolean) => void;
  /** Stop the mic and drop every node/ref pointing at it (mesh teardown). */
  resetLocalMedia: () => void;
}

/**
 * This device's microphone: acquisition, the Web Audio processing graph, the
 * live constraint setters, and device switching, each bound to its setting. The
 * only writer of lib/transmit.ts: wherever the mic goes live, flips or goes away.
 *
 * The processed track is a synthetic MediaStreamDestination output, so it
 * carries none of Chromium's mic DSP — those constraints are applied to the raw
 * device track instead, which is why both streams are held here.
 */
export function useLocalMedia(args: LocalMediaArgs): LocalMedia {
  const { setOutbound, profileRef, disposedRef } = args;

  const audioContextRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserNodeRef = useRef<AnalyserNode | null>(null);
  const rawStreamRef = useRef<MediaStream | null>(null);

  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micFailed, setMicFailed] = useState(false);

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
  // `micFailed` so `hasMic` greys out the Mute button instead
  // of leaving it stuck enabled over a dead track. Mirrors the camera/screen
  // `onended` handling (stopCamera/stopScreenShare callers above).
  const handleMicTrackEnded = useCallback(() => {
    if (disposedRef.current) return;
    rawStreamRef.current = null;
    localStreamRef.current = null;
    localStreamPromiseRef.current = null;
    if (gainNodeRef.current) { gainNodeRef.current.disconnect(); gainNodeRef.current = null; }
    if (analyserNodeRef.current) { analyserNodeRef.current.disconnect(); analyserNodeRef.current = null; }
    setMicAnalyser(null);
    setLocalStream(null);
    setMicFailed(true);
    setOutbound({ mic: null });
    writeTransmitting(false);
    showToast('Microphone disconnected.', { icon: MicOff });
  }, []);

  // Acquire a mic stream for `deviceId`, falling back once to the system
  // default device if `deviceId` turns out to be stale (OverconstrainedError/
  // NotFoundError — the previously-selected device vanished) rather than
  // failing outright and getting stuck retrying a dead exact-id constraint
  // forever. The stale id is cleared from settings so it isn't re-pinned.
  const acquireMicStream = useCallback(async (deviceId: string): Promise<MediaStream> => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: profileRef.current.micConstraintsFor(deviceId),
        video: false,
      });
    } catch (err) {
      if (deviceId && isStaleDeviceError(err)) {
        profileRef.current = deriveMediaProfile({ ...profileRef.current.settings, inputDeviceId: '' });
        writeSetting('inputDeviceId', '');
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

        // Without an AudioContext the raw stream is sent as is: no volume control or analysis.
        const ctx = getSharedAudioContext();
        const graph = ctx ? createMicProcessingGraph(ctx, stream, readSetting('micVolume')) : null;
        const sending = graph?.processedStream ?? stream;
        if (graph) {
          audioContextRef.current = ctx;
          gainNodeRef.current = graph.gainNode;
          analyserNodeRef.current = graph.analyserNode;
        }
        localStreamRef.current = sending;

        // A processed track is a synthetic Web Audio (MediaStreamDestination) output,
        // so it carries none of Chromium's mic DSP (AEC/NS/AGC) — those are applied (or
        // not) on the raw device track per the user's settings. Only the mute state
        // applies here; calling applyConstraints to "disable" that DSP throws
        // OverconstrainedError on a synthetic track and is a no-op regardless.
        for (const track of sending.getAudioTracks()) {
          track.enabled = micEnabledRef.current;
        }
        writeTransmitting(micEnabledRef.current);
        setOutbound({ mic: sending });

        setMicAnalyser(graph?.analyserNode ?? null);
        setLocalStream(sending);
        setMicFailed(false);
        return sending;
      })
      .catch((err) => {
        console.error('getUserMedia failed', err);
        showToast('No microphone available. You are in listen-only mode.', { icon: MicOff });
        localStreamRef.current = null;
        setMicAnalyser(null);
        setMicFailed(true);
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

  const prepareMedia = useCallback(() => {
    void ensureLocalStream();
  }, [ensureLocalStream]);

  const setMicEnabledExt = useCallback(
    (on: boolean) => {
      if (micEnabledRef.current === on) return;
      // Kept with no mic too: one acquired at join starts in it, never open for a frame.
      micEnabledRef.current = on;
      const stream = localStreamRef.current;
      if (!stream) return;
      for (const track of stream.getAudioTracks()) track.enabled = on;
      writeTransmitting(on);
      // mic-state carries the mute INTENT and useVoiceGate sets it, not this:
      // the transmit gate calls this on every edge, and announcing those would
      // spam the room and flicker remote mute icons.
    },
    [],
  );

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
  // processing graph, send the new mic, then dispose the old device + graph.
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
        const oldProcessed = localStreamRef.current;

        let nextStream: MediaStream;
        if (ctx) {
          const { gainNode, analyserNode: newAnalyser, processedStream } =
            createMicProcessingGraph(ctx, newRaw, readSetting('micVolume'));
          if (gainNodeRef.current) gainNodeRef.current.disconnect();
          if (analyserNodeRef.current) analyserNodeRef.current.disconnect();
          gainNodeRef.current = gainNode;
          analyserNodeRef.current = newAnalyser;
          setMicAnalyser(newAnalyser);
          nextStream = processedStream;
          // (Synthetic MediaStreamDestination track — no Chromium mic DSP to disable;
          // mute state is applied to nextStream below.)
        } else {
          setMicAnalyser(null);
          nextStream = newRaw;
        }

        for (const track of nextStream.getAudioTracks()) track.enabled = micEnabledRef.current;
        // Auto-recover if this (possibly fallen-back-to-default) device is
        // later unplugged/revoked mid-call.
        for (const track of newRaw.getAudioTracks()) track.onended = handleMicTrackEnded;

        setOutbound({ mic: nextStream });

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
        showToast('Could not switch microphone. Check the device is still connected.', { icon: MicOff });
      }
    })();
  }, [acquireMicStream, handleMicTrackEnded]);

  // Bound on the write rather than on one control, so every writer reaches the
  // live mic: Settings, the control bar, Reset and Import.
  useEffect(() => onSettingChange('inputDeviceId', setInputDevice), [setInputDevice]);
  // An effect, not a subscription: a dragged volume reaches the gain node and renders nothing.
  useEffect(() => onSettingChange('micVolume', (volume) => {
    if (gainNodeRef.current) gainNodeRef.current.gain.value = volume;
  }), []);
  useEffect(() => onSettingChange('noiseSuppression', setNoiseSuppression), [setNoiseSuppression]);
  useEffect(() => onSettingChange('echoCancellation', setEchoCancellation), [setEchoCancellation]);
  useEffect(() => onSettingChange('autoGainControl', setAutoGainControl), [setAutoGainControl]);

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
    setMicAnalyser(null);
    setLocalStream(null);
    setMicFailed(false);
    writeTransmitting(false);
  }, []);

  return {
    localStream,
    micFailed,
    ensureLocalStream,
    prepareMedia,
    setMicEnabled: setMicEnabledExt,
    resetLocalMedia,
  };
}
