import { app, desktopCapturer, session } from 'electron';
import type { ScreenSource } from '@chickadee/shared';
import { resolvePidFromHwnd, startCapture, stopCapture } from '@chickadee/process-loopback';
import { parseHwndFromWindowSourceId } from './screenShareLogic';
import { handleInvoke } from './ipcHandle';
import { pushToRenderer } from './mainWindow';

/**
 * - 'process': the shared window's own audio only, via WASAPI process-loopback.
 *   Architecturally cannot include Chickadee's own peer-audio mix, which lives
 *   in a different process. Delivered out-of-band as raw PCM frames, NOT as part
 *   of the getDisplayMedia() stream.
 * - 'system': whole-system loopback. Full-display shares only: they have no
 *   single owning process to isolate.
 * - 'none': audio wasn't requested, or a window's own audio couldn't be captured.
 */
export type ScreenAudioMode = 'process' | 'system' | 'none';

let pendingShare: { sourceId: string; audioMode: ScreenAudioMode } | null = null;
let processCaptureActive = false;

// set-share-source and stop-screen-audio-capture run one at a time: a stop that
// landed during startCapture would see processCaptureActive false and leak it.
let captureOps: Promise<unknown> = Promise.resolve();
function serialize<T>(op: () => Promise<T>): Promise<T> {
  const run = captureOps.then(op, op);
  captureOps = run.catch(() => {});
  return run;
}

async function stopProcessCapture(): Promise<void> {
  if (!processCaptureActive) return;
  processCaptureActive = false;
  try {
    await stopCapture();
  } catch (err) {
    console.error('process-loopback stopCapture failed', err);
  }
}

// Native capture can end itself mid-share (the target process crashed).
// processCaptureActive is stale at that point, so route through
// stopProcessCapture() to actually release the native resources, then tell the
// renderer so it can drop the dead track instead of going silently mute.
async function handleProcessCaptureStoppedUnexpectedly(): Promise<void> {
  if (!processCaptureActive) return; // an explicit stop already raced this
  await stopProcessCapture();
  pushToRenderer('chickadee:screen-audio-capture-ended');
}

/** For a renderer that reloaded: nothing is left to take the capture's frames or to stop it. */
export function releaseScreenShare(): Promise<void> {
  pendingShare = null;
  return serialize(stopProcessCapture);
}

export function configureScreenShare(): void {
  handleInvoke('chickadee:get-screen-sources', async (): Promise<ScreenSource[]> => {
    const sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: true,
    });
    return sources.map((source) => ({
      id: source.id,
      name: source.name,
      thumbnail: source.thumbnail.toDataURL(),
      appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
    }));
  });

  // Decided up front, before the renderer calls getDisplayMedia(), so the
  // setDisplayMediaRequestHandler callback below never has to await native
  // activation mid-negotiation.
  handleInvoke(
    'chickadee:set-share-source',
    (_e, sourceId: string, audio: boolean): Promise<ScreenAudioMode> =>
      serialize(async (): Promise<ScreenAudioMode> => {
        await stopProcessCapture(); // one audio source at a time; always start clean

        if (!audio) {
          pendingShare = { sourceId, audioMode: 'none' };
          return 'none';
        }

        const hwnd = parseHwndFromWindowSourceId(sourceId);
        // The pid lookup inside the try: it throws too when the module's binary cannot load.
        try {
          const pid = hwnd != null ? resolvePidFromHwnd(hwnd) : null;
          if (pid != null) {
            await startCapture(
              pid,
              true,
              (chunk) => {
                pushToRenderer('chickadee:screen-audio-frame', chunk);
              },
              () => {
                void handleProcessCaptureStoppedUnexpectedly();
              },
            );
            processCaptureActive = true;
            pendingShare = { sourceId, audioMode: 'process' };
            return 'process';
          }
        } catch (err) {
          console.warn('process-loopback capture failed, sharing the window without audio', err);
        }

        // Never system loopback for a window: that mix carries the call and echoes it back to the room.
        const audioMode = hwnd != null ? 'none' : 'system';
        pendingShare = { sourceId, audioMode };
        return audioMode;
      }),
  );

  handleInvoke('chickadee:stop-screen-audio-capture', (): Promise<void> => serialize(stopProcessCapture));

  // Best-effort: if the app quits mid-share, let the native capture thread
  // wind down cleanly rather than relying solely on process-exit teardown.
  app.on('will-quit', () => {
    void stopProcessCapture();
  });

  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      const wanted = pendingShare;
      pendingShare = null;
      desktopCapturer
        .getSources({ types: ['screen', 'window'] })
        .then((sources) => {
          const source = sources.find((s) => s.id === wanted?.sourceId);
          // null, not {}: a video request answered with {} makes the callback throw (measured, Electron 45).
          if (!source) {
            callback(null);
            return;
          }
          // 'process' audio arrives out-of-band (see chickadee:screen-audio-frame)
          // and the renderer builds its own track from those frames, so this
          // getDisplayMedia() stream carries no audio track for that case.
          callback({ video: source, audio: wanted?.audioMode === 'system' ? 'loopback' : undefined });
        })
        .catch(() => callback(null));
    },
    { useSystemPicker: false },
  );
}
