import { CameraOff, MicOff, MonitorX } from 'lucide-react';
import { useSlice } from '../hooks/useSlice';
import { NO_OUTBOUND, type Outbound } from '../webrtc/peerLink';
import {
  buildMicAudioConstraints,
  buildVideoCaptureConstraints,
  createMicProcessingGraph,
  createVoiceBus,
  isStaleDeviceError,
} from '../webrtc/mediaConstraints';
import { getSharedAudioContext } from './audioContext';
import { readCurrentRoom, subscribeCurrentRoom } from './currentRoom';
import { setMicAnalyser } from './micLevel';
import { createRnnoiseNode } from './rnnoise';
import { onSettingChange, readSetting, writeSetting } from './settings';
import { playCue } from './sfx';
import { showToast } from './toasts';
import { writeTransmitting } from './transmit';

export interface LocalCapture {
  /** The stream we send while a device mic is installed. */
  mic: MediaStream | null;
  /** The last acquisition failed or the open mic died; one still pending is not a failure. */
  micFailed: boolean;
  /** Sent as is, and shown in our own view. */
  camera: MediaStream | null;
  /** The raw capture, for our own stage view; links get the wire stream through `Outbound`. */
  screen: MediaStream | null;
  /** The desktopCapturer source id `screen` captures. */
  screenSource: string | null;
}

/**
 * This device's mic, camera and screen share, and the `Outbound` value the mesh
 * sends. It follows the current room by itself: the mic is wanted in a room or
 * while held (the Voice & audio tab), the camera and the share start only in a room
 * and a leave ends both. A room switch keeps all three.
 *
 * What we send as the mic is the voice bus (gate GainNode -> MediaStreamDestination),
 * one stream for the app's life that is `Outbound.mic` whenever the mic is wanted,
 * with or without a device mic: the device graph feeds the gate, which is the transmit
 * gate. It carries none of Chromium's mic DSP, so those constraints go to the raw
 * device track, which is why both streams are held. Without an AudioContext the raw
 * stream is sent as is, gated by `track.enabled`. It is the only writer of
 * the mic part of lib/transmit.ts and of the mic analyser in lib/micLevel.ts.
 *
 * Each source has a request counter that its start, its stop and (the mic) its
 * device switch all move: a request landing after its counter moved is stopped
 * and discarded, so nothing opened for a room we left goes live.
 */
const INITIAL: LocalCapture = { mic: null, micFailed: false, camera: null, screen: null, screenSource: null };
let state = INITIAL;
let outbound = NO_OUTBOUND;
const listeners = new Set<() => void>();
const outboundListeners = new Set<(out: Outbound) => void>();

export function readLocalCapture(): LocalCapture {
  return state;
}

export function subscribeLocalCapture(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLocalCapture<T>(select: (capture: LocalCapture) => T, isEqual?: (a: T, b: T) => boolean): T {
  return useSlice(subscribeLocalCapture, () => state, select, isEqual);
}

export function readOutbound(): Outbound {
  return outbound;
}

export function subscribeOutbound(listener: (out: Outbound) => void): () => void {
  outboundListeners.add(listener);
  return () => {
    outboundListeners.delete(listener);
  };
}

function patch(change: Partial<LocalCapture>): void {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

function setOutbound(change: Partial<Outbound>, force = false): void {
  if (!force && (Object.keys(change) as (keyof Outbound)[]).every((key) => outbound[key] === change[key])) return;
  outbound = { ...outbound, ...change };
  for (const listener of outboundListeners) listener(outbound);
}

const stopTracks = (stream: MediaStream | null): void => {
  for (const track of stream?.getTracks() ?? []) track.stop();
};

/** True while `acquire` clears a stale pin, the one device write a pending open makes itself. */
let clearingStalePin = false;

/** One acquisition for the mic and the camera, falling back once to the system default when the pinned device is gone, and forgetting the pin. */
async function acquire(kind: 'mic' | 'camera'): Promise<{ stream: MediaStream; deviceId: string }> {
  const key = kind === 'mic' ? 'inputDeviceId' : 'cameraDeviceId';
  const open = (id: string): Promise<MediaStream> =>
    navigator.mediaDevices.getUserMedia(
      kind === 'mic'
        ? {
            audio: buildMicAudioConstraints(
              id,
              readSetting('echoCancellation'),
              readSetting('autoGainControl'),
              chromiumSuppression(),
            ),
            video: false,
          }
        : { video: buildVideoCaptureConstraints(readSetting('cameraResolution'), readSetting('cameraFramerate'), '720p', id) },
    );
  const deviceId = readSetting(key);
  try {
    return { stream: await open(deviceId), deviceId };
  } catch (err) {
    if (!deviceId || !isStaleDeviceError(err)) throw err;
    clearingStalePin = true;
    writeSetting(key, '');
    clearingStalePin = false;
    return { stream: await open(''), deviceId: '' };
  }
}

// Mic

let holds = 0;
let micEnabled = true;
let micRequest = 0;
let micPending: Promise<void> | null = null;
let rawMic: MediaStream | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let suppressor: AudioWorkletNode | null = null;
let suppressorLoad: Promise<void> | null = null;
let gainNode: GainNode | null = null;
let analyserNode: AnalyserNode | null = null;
let bus: { gate: GainNode; destination: AudioNode; stream: MediaStream } | null = null;

const micWanted = (): boolean => readCurrentRoom() !== null || holds > 0;

// Chromium's suppressor covers until RNNoise is in the path (first load, failed load, no AudioContext).
const chromiumSuppression = (): boolean => {
  const mode = readSetting('noiseSuppression');
  return mode === 'standard' || (mode === 'strong' && !suppressor);
};

function routeMic(): void {
  if (!sourceNode || !gainNode) return;
  sourceNode.disconnect();
  suppressor?.disconnect();
  if (readSetting('noiseSuppression') === 'strong' && suppressor) sourceNode.connect(suppressor).connect(gainNode);
  else sourceNode.connect(gainNode);
}

function loadSuppressor(): void {
  if (readSetting('noiseSuppression') !== 'strong' || !micWanted() || suppressorLoad) return;
  const ctx = getSharedAudioContext();
  if (!ctx) return;
  suppressorLoad = createRnnoiseNode(ctx).then(
    (node) => {
      suppressor = node;
      routeMic();
      reopenForProcessing();
    },
    (err) => {
      suppressorLoad = null;
      console.error('noise suppressor failed to load', err);
      showToast('Strong noise suppression could not start. Using Standard.', { icon: MicOff });
    },
  );
}

/** Where typed speech enters our outgoing voice: after the gate and RNNoise, so mute, PTT and the VAD never gate it. Null unless the bus is what we send. */
export function voiceInput(): AudioNode | null {
  return bus && outbound.mic === bus.stream ? bus.destination : null;
}

/** The mic stays open until the returned release is called, outside a room too. */
export function holdMic(): () => void {
  holds += 1;
  followMic();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    followMic();
  };
}

/** The gate's decision is kept with no mic too: one acquired later starts in it, never open for a frame. */
export function setMicEnabled(on: boolean): void {
  if (micEnabled === on) return;
  micEnabled = on;
  const ctx = getSharedAudioContext();
  if (bus && ctx) {
    const t = ctx.currentTime;
    bus.gate.gain.cancelScheduledValues(t);
    bus.gate.gain.setTargetAtTime(on ? 1 : 0, t, 0.004);
  }
  if (!state.mic) return;
  if (!bus) for (const track of state.mic.getAudioTracks()) track.enabled = on;
  writeTransmitting(on);
}

function installMic(raw: MediaStream): void {
  const ctx = getSharedAudioContext();
  // Without an AudioContext the raw stream is sent as is: no volume control or analysis.
  const graph = ctx && bus ? createMicProcessingGraph(ctx, raw, readSetting('micVolume'), bus.gate) : null;
  const mic = graph && bus ? bus.stream : raw;
  const oldRaw = rawMic;
  const oldMic = state.mic;
  // The shared AudioContext is never closed here; SFX needs it across join/leave cycles.
  sourceNode?.disconnect();
  gainNode?.disconnect();
  analyserNode?.disconnect();
  sourceNode = graph?.source ?? null;
  gainNode = graph?.gainNode ?? null;
  analyserNode = graph?.analyserNode ?? null;
  routeMic();
  rawMic = raw;
  watchDevices(false);
  for (const track of raw.getAudioTracks()) track.onended = () => micEnded(raw);
  if (!graph) for (const track of raw.getAudioTracks()) track.enabled = micEnabled;
  writeTransmitting(micEnabled);
  setOutbound({ mic });
  setMicAnalyser(analyserNode);
  patch({ mic, micFailed: false });
  // Cleared first: a swap is intentional, not a failure, whether or not stop() fires it.
  for (const track of oldRaw?.getTracks() ?? []) {
    track.onended = null;
    track.stop();
  }
  if (oldMic !== oldRaw && oldMic !== bus?.stream) stopTracks(oldMic);
}

/** Stops the mic and every node pointing at it. */
function dropMic(): void {
  for (const track of rawMic?.getTracks() ?? []) track.onended = null;
  stopTracks(rawMic);
  if (state.mic !== rawMic && state.mic !== bus?.stream) stopTracks(state.mic);
  sourceNode?.disconnect();
  gainNode?.disconnect();
  analyserNode?.disconnect();
  rawMic = sourceNode = gainNode = analyserNode = null;
  setMicAnalyser(null);
  writeTransmitting(false);
  if (!bus) setOutbound({ mic: null });
}

function releaseMic(): void {
  if (!rawMic && !micPending && !state.micFailed) return;
  micRequest += 1;
  micPending = null;
  dropMic();
  patch({ mic: null, micFailed: false });
}

function micEnded(raw: MediaStream): void {
  if (raw !== rawMic) return;
  dropMic();
  patch({ mic: null, micFailed: true });
  showToast('Microphone disconnected.', { icon: MicOff });
  if (!micWanted()) return;
  watchDevices(true);
  openMic();
}

function openMic(): void {
  if (rawMic || micPending) return;
  loadSuppressor();
  const req = (micRequest += 1);
  const pending: Promise<void> = acquire('mic')
    .then(({ stream }) => {
      if (req !== micRequest) stopTracks(stream);
      else installMic(stream);
    })
    .catch((err) => {
      if (req !== micRequest) return;
      console.error('getUserMedia failed', err);
      showToast('No microphone available. You are in listen-only mode.', { icon: MicOff });
      patch({ micFailed: true });
      watchDevices(true);
    })
    .finally(() => {
      if (micPending === pending) micPending = null;
    });
  micPending = pending;
}

/** Acquires the new device, then swaps it in; only the newest switch may go live. */
function switchMic(): void {
  if (!rawMic) {
    if (clearingStalePin) return;
    // A failed or pending open reopens on the new device; openMic's request bump discards the pending one.
    micPending = null;
    if (micWanted()) openMic();
    return;
  }
  const req = (micRequest += 1);
  void acquire('mic')
    .then(({ stream }) => {
      if (req !== micRequest) stopTracks(stream);
      else installMic(stream);
    })
    .catch((err) => {
      if (req !== micRequest) return;
      console.error('input device switch failed', err);
      showToast('Could not switch microphone. Check the device is still connected.', { icon: MicOff });
    });
}

let processingReopenQueued = false;
// Chromium ignores applyConstraints for audio processing on a live track (measured, Electron 45), so a change reopens the mic.
function reopenForProcessing(): void {
  if (processingReopenQueued) return;
  processingReopenQueued = true;
  queueMicrotask(() => {
    processingReopenQueued = false;
    if (rawMic || micPending) switchMic();
  });
}

function retryMic(): void {
  if (micWanted() && !rawMic && !micPending) openMic();
}

// Only while the mic is missing: a devicechange listener (or enumerateDevices) starts Chromium's
// video capture service (~65 MB, measured), which then lives as long as the app.
function watchDevices(on: boolean): void {
  if (on) navigator.mediaDevices?.addEventListener('devicechange', retryMic);
  else navigator.mediaDevices?.removeEventListener('devicechange', retryMic);
}

function followMic(): void {
  if (micWanted()) {
    const ctx = getSharedAudioContext();
    if (ctx) bus ??= createVoiceBus(ctx, micEnabled);
    // Before openMic: links built at join get the mic sender at construction, even while getUserMedia is pending or failed.
    if (bus) setOutbound({ mic: bus.stream });
    openMic();
  } else {
    releaseMic();
    setOutbound({ mic: null });
    watchDevices(false);
  }
}

// Bound on the write rather than on one control, so every writer reaches the
// live mic: Settings, the control bar, Reset and Import.
onSettingChange('inputDeviceId', switchMic);
onSettingChange('micVolume', (volume) => {
  if (gainNode) gainNode.gain.value = volume;
});
onSettingChange('noiseSuppression', () => {
  loadSuppressor();
  routeMic();
  reopenForProcessing();
});
onSettingChange('echoCancellation', () => reopenForProcessing());
onSettingChange('autoGainControl', () => reopenForProcessing());

// Camera

let cameraRequest = 0;
let cameraOpening = false;
/** The id the live camera was ACTUALLY opened with, '' after a stale-device fallback. */
let openedCameraId = '';

function startCamera(): void {
  const req = (cameraRequest += 1);
  cameraOpening = true;
  void acquire('camera')
    .then(({ stream, deviceId }) => {
      if (req !== cameraRequest) {
        stopTracks(stream);
        return;
      }
      cameraOpening = false;
      const track = stream.getVideoTracks()[0];
      if (!track) return;
      track.contentHint = 'motion';
      // Auto-disable if the camera is unplugged or revoked.
      track.onended = () => {
        if (state.camera === stream) stopCamera();
      };
      openedCameraId = deviceId;
      setOutbound({ camera: stream });
      patch({ camera: stream });
    })
    .catch((err) => {
      if (req !== cameraRequest) return;
      cameraOpening = false;
      // A restart's new camera failed, and the old one is stopped already: now it goes off for real.
      if (state.camera) stopCamera();
      console.error('camera getUserMedia failed', err);
      showToast('Could not start the camera.', { icon: CameraOff });
    });
}

export function stopCamera(): void {
  cameraRequest += 1;
  cameraOpening = false;
  const camera = state.camera;
  if (!camera) return;
  setOutbound({ camera: null });
  stopTracks(camera);
  patch({ camera: null });
}

/** A press while the camera is opening cancels it. The cue follows the press, so a device restart stays silent; out of a room a press starts nothing and plays nothing. */
export function toggleCamera(): void {
  if (state.camera || cameraOpening) {
    stopCamera();
    playCue('camera-off');
  } else if (readCurrentRoom() !== null) {
    startCamera();
    playCue('camera-on');
  }
}

// A pick while the camera is live or still opening restarts it (stop + start; no audio graph or
// must-not-drop sender to preserve), compared against the id ACTUALLY opened so
// the stale fallback, which persists '', cannot restart it twice. The old tracks stop without
// publishing a null between: the stage reads a camera gone null as turned off, and would release it.
onSettingChange('cameraDeviceId', (id) => {
  if (clearingStalePin || !(cameraOpening || (state.camera && id !== openedCameraId))) return;
  if (state.camera) stopTracks(state.camera);
  startCamera();
});

// Screen

let screenRequest = 0;
let screenStarting = false;
// Capture tracks are swapped into this ONE MediaStream so its id (the SDP msid)
// stays stable across stop, restart and a source switch. Receivers match the announced screen-state
// id against the received stream id, and replaceTrack keeps the original msid,
// so a fresh stream would announce an id never on the wire.
let screenWire: MediaStream | null = null;
// Native per-process audio: a track generator fed from main-process PCM frames,
// the writer to close, and the IPC unsubscribes. Live only for a process-audio share.
let screenAudio: {
  generator: MediaStreamTrackGenerator<AudioData>;
  writer: WritableStreamDefaultWriter<AudioData>;
  off: () => void;
} | null = null;

function stopScreenAudio(): void {
  if (screenAudio) {
    screenAudio.off();
    screenAudio.writer.close().catch(() => {});
    screenAudio.generator.stop();
    screenAudio = null;
  }
  void window.chickadee?.stopScreenAudioCapture?.();
}

export function stopScreenShare(): void {
  screenRequest += 1;
  const screen = state.screen;
  if (!screen) return;
  setOutbound({ screen: null });
  stopTracks(screen);
  // Empty the wire stream but keep the wrapper so the next share reuses its id.
  // Its tracks are the ones stopped above, bar the process-audio generator's.
  const wire = screenWire;
  if (wire) for (const track of wire.getTracks()) wire.removeTrack(track);
  stopScreenAudio();
  patch({ screen: null, screenSource: null });
}

export function startScreenShare(sourceId: string, withAudio: boolean): void {
  if (readCurrentRoom() === null || screenStarting) return;
  if (!window.chickadee?.setShareSource) {
    showToast('Screen sharing is unavailable (preload bridge not loaded).', { icon: MonitorX });
    return;
  }

  const req = (screenRequest += 1);
  screenStarting = true;
  void (async () => {
    try {
      // Tell main which source the picker chose; for a window share with audio
      // this also starts native per-process WASAPI capture (main resolves the
      // window's owning process and captures only ITS audio: architecturally
      // excluding our own locally-played peer voices, unlike whole-system
      // loopback, which bakes them back in and echoes everyone to everyone).
      // audioMode reports which path actually won: 'process' (audio arrives
      // separately as PCM frames, built into a track below), 'system' (the
      // getDisplayMedia() stream below carries a normal loopback audio track:
      // full-display shares only), or 'none' (also a window whose own audio
      // couldn't be captured).
      const audioMode = await window.chickadee.setShareSource(sourceId, withAudio);

      const video = buildVideoCaptureConstraints(readSetting('screenResolution'), readSetting('screenFramerate'), '1080p');
      let screen: MediaStream;
      try {
        screen = await navigator.mediaDevices.getDisplayMedia({ video, audio: audioMode === 'system' });
      } catch (audioErr) {
        if (audioMode !== 'system') throw audioErr;
        // System-audio capture can fail; retry video-only.
        console.warn('screen audio capture failed, retrying video-only', audioErr);
        await window.chickadee.setShareSource(sourceId, false);
        screen = await navigator.mediaDevices.getDisplayMedia({ video, audio: false });
      }

      if (req !== screenRequest) {
        stopTracks(screen);
        void window.chickadee?.stopScreenAudioCapture?.();
        return;
      }

      const screenVideoTrack = screen.getVideoTracks()[0];
      const prev = state.screen;
      const keepAudio = audioMode === 'process' ? screenAudio : null;
      const wire = (screenWire ??= new MediaStream());
      for (const track of wire.getTracks()) if (track !== keepAudio?.generator) wire.removeTrack(track);
      if (screenAudio && !keepAudio) stopScreenAudio();
      for (const track of screen.getTracks()) wire.addTrack(track);

      if (audioMode === 'process' && !screenAudio) {
        // Synthesize a real MediaStreamTrack from the raw PCM frames main pushes
        // over IPC (WebCodecs Insertable Streams): sample-accurate timestamps
        // derived from cumulative frame count, not wall clock, so IPC delivery
        // jitter can't cause glitches.
        const generator = new MediaStreamTrackGenerator<AudioData>({ kind: 'audio' });
        const writer = generator.writable.getWriter();
        let timestampUs = 0;
        const offFrames = window.chickadee.onScreenAudioFrame((chunk) => {
          const BYTES_PER_FRAME = 4; // 16-bit stereo
          const numberOfFrames = Math.floor(chunk.byteLength / BYTES_PER_FRAME);
          if (numberOfFrames === 0) return;
          try {
            const audioData = new AudioData({
              format: 's16',
              sampleRate: 48000,
              numberOfFrames,
              numberOfChannels: 2,
              timestamp: timestampUs,
              // IPC delivers a plain ArrayBuffer-backed Uint8Array; TS's stricter
              // typed-array generics just don't know that statically.
              data: chunk as unknown as BufferSource,
            });
            timestampUs += Math.round((numberOfFrames / 48000) * 1e6);
            void writer.write(audioData).catch(() => {});
          } catch {
            // Writer/generator already torn down (stop() raced an in-flight frame).
          }
        });
        // The native capture can self-stop mid-share (e.g. the shared window's
        // process crashed). Video may still be fine, so only drop the audio side
        // and surface it, rather than the track going quiet with no explanation.
        const offEnded = window.chickadee.onScreenAudioCaptureEnded?.(() => {
          stopScreenAudio();
          showToast('Screen audio capture ended unexpectedly (the shared window may have closed).', { icon: MonitorX });
        });
        screenAudio = {
          generator,
          writer,
          off: () => {
            offFrames();
            offEnded?.();
          },
        };
        wire.addTrack(generator);
      }
      if (withAudio && audioMode === 'none') showToast("Couldn't capture this window's sound, so you're sharing video only.", { icon: MonitorX });

      // Forced on a switch: `wire` is the same object, but its tracks changed.
      setOutbound({ screen: wire }, prev != null);
      // The OS "Stop sharing" affordance / closing the source ends the track.
      if (screenVideoTrack) screenVideoTrack.onended = () => stopScreenShare();
      patch({ screen, screenSource: sourceId });
      // Stopped after the swap; stop() fires no 'ended', so the old onended cannot end the share.
      stopTracks(prev);
    } catch (err) {
      console.error('screen share failed', err);
      // A failed switch ends the share: main already dropped the old window's audio.
      if (state.screen) stopScreenShare();
      showToast('Could not start screen share.', { icon: MonitorX });
      void window.chickadee?.stopScreenAudioCapture?.();
    } finally {
      // Only the request's own end clears it, so a pick made meanwhile is ignored
      // and this one's cleanup can never hit a newer share.
      screenStarting = false;
    }
  })();
}

// Registered at import, so the mic starts opening before useSignaling's listener sends join-room.
subscribeCurrentRoom(() => {
  if (readCurrentRoom() === null) {
    stopCamera();
    stopScreenShare();
  }
  followMic();
});

/** Module state outlives a test, so a test that touches it starts from here. */
export function resetLocalCapture(): void {
  holds = 0;
  stopCamera();
  stopScreenShare();
  releaseMic();
  watchDevices(false);
  micEnabled = true;
  suppressor = suppressorLoad = sourceNode = null;
  bus = null;
  screenWire = null;
  screenStarting = false;
  state = INITIAL;
  outbound = NO_OUTBOUND;
}
