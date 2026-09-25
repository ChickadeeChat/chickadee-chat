import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PeerId } from '@chickadee/shared';
import type { SetMirror } from '../lib/localPeer';
import { useAutoClearError } from './useAutoClearError';
import type { PeerLink } from '../webrtc/peerLink';
import type { MediaProfile } from '../webrtc/mediaProfile';

export interface ScreenCaptureArgs {
  /** The mesh's live links — a share is pushed to every one of them. */
  linksRef: RefObject<Map<PeerId, PeerLink>>;
  profileRef: RefObject<MediaProfile>;
  /** Set once the mesh is torn down, so an in-flight picker result is discarded. */
  disposedRef: RefObject<boolean>;
  setMirror: SetMirror;
}

export interface ScreenCapture {
  sharingScreen: boolean;
  localScreenStream: MediaStream | null;
  screenError: string | null;
  /** Read by ensureLink. */
  sharingScreenRef: RefObject<boolean>;
  /**
   * The persistent wire stream whose id peers match against screen-state. Its
   * tracks are swapped on each share so the msid survives stop/restart.
   */
  screenWireStreamRef: RefObject<MediaStream | null>;
  startScreenShare: (sourceId: string, withAudio: boolean) => void;
  stopScreenShare: () => void;
  /** Full reset for mesh teardown — unlike stopScreenShare, drops the wire
   *  stream too, since a fresh session rebuilds links and senders anyway. */
  resetScreenState: () => void;
}

/**
 * Screen capture and its audio. A window share's audio arrives as raw PCM from
 * main's per-process WASAPI capture and is turned into a real track here via
 * WebCodecs; a full-display share falls back to a normal loopback audio track on
 * the getDisplayMedia stream itself.
 */
export function useScreenCapture(args: ScreenCaptureArgs): ScreenCapture {
  const { linksRef, profileRef, disposedRef, setMirror } = args;

  const [sharingScreen, setSharingScreen] = useState(false);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [screenError, setScreenError] = useAutoClearError();

  const screenStreamRef = useRef<MediaStream | null>(null);
  // Capture tracks are swapped into this ONE MediaStream so its id (the SDP
  // msid) stays stable across stop/restart. Receivers match the announced
  // screen-state id against the received stream id, and replaceTrack keeps the
  // original msid — so a fresh stream would announce an id never on the wire.
  const screenWireStreamRef = useRef<MediaStream | null>(null);
  const sharingScreenRef = useRef(false);
  // Native per-process screen audio (see startScreenShare): a MediaStreamTrackGenerator
  // fed from main-process PCM frames, plus the writer + IPC unsubscribe needed to tear it down.
  const screenAudioGeneratorRef = useRef<MediaStreamTrackGenerator<AudioData> | null>(null);
  const screenAudioWriterRef = useRef<WritableStreamDefaultWriter<AudioData> | null>(null);
  const screenAudioUnsubscribeRef = useRef<(() => void) | null>(null);
  const screenAudioTimestampUsRef = useRef(0);

  // Tears down the native-process-audio track built in startScreenShare (see
  // there for why it exists): stop listening for PCM frames, close the
  // generator's writer/track, and tell main to stop the WASAPI capture.
  const stopScreenAudioGenerator = useCallback(() => {
    screenAudioUnsubscribeRef.current?.();
    screenAudioUnsubscribeRef.current = null;
    const writer = screenAudioWriterRef.current;
    screenAudioWriterRef.current = null;
    if (writer) writer.close().catch(() => {});
    const generator = screenAudioGeneratorRef.current;
    screenAudioGeneratorRef.current = null;
    if (generator) generator.stop();
    void window.chickadee?.stopScreenAudioCapture?.();
  }, []);

  const stopScreenShare = useCallback(() => {
    for (const link of linksRef.current.values()) link.setLocalScreenStream(null);
    const screen = screenStreamRef.current;
    if (screen) for (const track of screen.getTracks()) track.stop();
    // Empty the wire stream but keep the wrapper so the next share reuses its id
    // (stable msid across stop/restart). Tracks are the same objects stopped above
    // (except the process-audio generator track, stopped by stopScreenAudioGenerator).
    const wire = screenWireStreamRef.current;
    if (wire) for (const track of wire.getTracks()) wire.removeTrack(track);
    stopScreenAudioGenerator();
    screenStreamRef.current = null;
    sharingScreenRef.current = false;
    setSharingScreen(false);
    setLocalScreenStream(null);
  }, [stopScreenAudioGenerator]);

  const startScreenShare = useCallback(
    (sourceId: string, withAudio: boolean) => {
      if (sharingScreenRef.current) return;
      setScreenError(null);

      if (!window.chickadee?.setShareSource) {
        setScreenError('Screen sharing is unavailable (preload bridge not loaded).');
        return;
      }

      void (async () => {
        try {
          // Tell main which source the picker chose; for a window share with audio
          // this also starts native per-process WASAPI capture (main resolves the
          // window's owning process and captures only ITS audio — architecturally
          // excluding our own locally-played peer voices, unlike whole-system
          // loopback, which bakes them back in and echoes everyone to everyone).
          // audioMode reports which path actually won: 'process' (audio arrives
          // separately as PCM frames, built into a track below), 'system' (the
          // getDisplayMedia() stream below carries a normal loopback audio track —
          // the only option for a full-display share, or if process capture failed),
          // or 'none'.
          const audioMode = await window.chickadee.setShareSource(sourceId, withAudio);

          const videoConstraints = profileRef.current.screenConstraints;
          let screen: MediaStream;
          try {
            screen = await navigator.mediaDevices.getDisplayMedia({
              video: videoConstraints,
              audio: audioMode === 'system',
            });
          } catch (audioErr) {
            if (audioMode !== 'system') throw audioErr;
            // System-audio capture can fail (e.g. some window shares); retry video-only.
            console.warn('screen audio capture failed, retrying video-only', audioErr);
            await window.chickadee.setShareSource(sourceId, false);
            screen = await navigator.mediaDevices.getDisplayMedia({
              video: videoConstraints,
              audio: false,
            });
          }

          if (disposedRef.current) {
            for (const track of screen.getTracks()) track.stop();
            return;
          }

          // Hint the encoder this is detailed/static content (text, UI, game) so
          // it preserves sharpness over frame rate — pairs with the screen
          // sender's 'maintain-resolution' degradation preference.
          const screenVideoTrack = screen.getVideoTracks()[0];
          if (screenVideoTrack) screenVideoTrack.contentHint = 'detail';

          screenStreamRef.current = screen;
          sharingScreenRef.current = true;
          // Swap the fresh capture tracks into the persistent wire stream so its
          // id, which the screen mirror announces, stays stable across stop/restart.
          const wire = (screenWireStreamRef.current ??= new MediaStream());
          for (const track of wire.getTracks()) wire.removeTrack(track);
          for (const track of screen.getTracks()) wire.addTrack(track);

          if (audioMode === 'process') {
            // Synthesize a real MediaStreamTrack from the raw PCM frames main pushes
            // over IPC (WebCodecs Insertable Streams) — sample-accurate timestamps
            // derived from cumulative frame count, not wall clock, so IPC delivery
            // jitter can't cause glitches.
            const generator = new MediaStreamTrackGenerator<AudioData>({ kind: 'audio' });
            const writer = generator.writable.getWriter();
            screenAudioGeneratorRef.current = generator;
            screenAudioWriterRef.current = writer;
            screenAudioTimestampUsRef.current = 0;
            screenAudioUnsubscribeRef.current = window.chickadee.onScreenAudioFrame((chunk) => {
              const BYTES_PER_FRAME = 4; // 16-bit stereo
              const numberOfFrames = Math.floor(chunk.byteLength / BYTES_PER_FRAME);
              if (numberOfFrames === 0) return;
              try {
                const audioData = new AudioData({
                  format: 's16',
                  sampleRate: 48000,
                  numberOfFrames,
                  numberOfChannels: 2,
                  timestamp: screenAudioTimestampUsRef.current,
                  // IPC delivers a plain ArrayBuffer-backed Uint8Array; TS's stricter
                  // typed-array generics just don't know that statically.
                  data: chunk as unknown as BufferSource,
                });
                screenAudioTimestampUsRef.current += Math.round((numberOfFrames / 48000) * 1e6);
                void writer.write(audioData).catch(() => {});
              } catch {
                // Writer/generator already torn down (stop() raced an in-flight frame).
              }
            });
            wire.addTrack(generator);
          }

          for (const link of linksRef.current.values()) link.setLocalScreenStream(wire);
          // The OS "Stop sharing" affordance / closing the source ends the track.
          const videoTrack = screen.getVideoTracks()[0];
          if (videoTrack) videoTrack.onended = () => stopScreenShare();

          setSharingScreen(true);
          setLocalScreenStream(screen);
        } catch (err) {
          console.error('screen share failed', err);
          setScreenError('Could not start screen share.');
        }
      })();
    },
    [stopScreenShare],
  );

  // Keyed on the state, so every way a share ends reaches the Local Peer: a mesh
  // teardown resets it without going through stopScreenShare. The wire stream is
  // in place before the flag flips.
  useEffect(
    () => setMirror('screen-state', { streamId: sharingScreen ? (screenWireStreamRef.current?.id ?? null) : null }),
    [sharingScreen, setMirror],
  );

  // The native capture can self-stop mid-share (e.g. the shared window's
  // process crashed) without ever calling stopScreenShare() — see
  // packages/process-loopback's onStopped callback. Video may still be fine,
  // so only drop the audio side and surface it, rather than the track just
  // going quiet with no explanation.
  useEffect(() => {
    return window.chickadee?.onScreenAudioCaptureEnded?.(() => {
      if (!screenAudioGeneratorRef.current) return;
      stopScreenAudioGenerator();
      setScreenError('Screen audio capture ended unexpectedly (the shared window may have closed).');
    });
  }, [stopScreenAudioGenerator, setScreenError]);

  const resetScreenState = useCallback(() => {
    const screen = screenStreamRef.current;
    if (screen) for (const track of screen.getTracks()) track.stop();
    screenAudioUnsubscribeRef.current?.();
    screenAudioUnsubscribeRef.current = null;
    screenAudioWriterRef.current?.close().catch(() => {});
    screenAudioWriterRef.current = null;
    screenAudioGeneratorRef.current?.stop();
    screenAudioGeneratorRef.current = null;
    void window.chickadee?.stopScreenAudioCapture?.();
    screenStreamRef.current = null;
    // A fresh session rebuilds links/senders, so a fresh wire id is fine.
    screenWireStreamRef.current = null;
    sharingScreenRef.current = false;
    setSharingScreen(false);
    setLocalScreenStream(null);
    setScreenError(null);
  }, [setScreenError]);

  return {
    sharingScreen,
    localScreenStream,
    screenError,
    sharingScreenRef,
    screenWireStreamRef,
    startScreenShare,
    stopScreenShare,
    resetScreenState,
  };
}
