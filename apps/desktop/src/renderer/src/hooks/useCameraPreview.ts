import { useEffect, useState } from 'react';

import { buildVideoCaptureConstraints } from '../webrtc/mediaConstraints';

/**
 * A local camera preview for Settings → Video, opened only while `active`: a
 * webcam LED lighting up because a tab was opened reads as surveillance, so the
 * caller puts this behind an explicit button. Built with the SAME constraint
 * builder the mesh uses, so the preview shows the device and resolution that
 * will actually be sent. Every change of input and the unmount stop the tracks
 * because a leaked track keeps the LED on after the modal has closed.
 */
export function useCameraPreview(opts: {
  active: boolean;
  deviceId: string;
  resolution: string;
  framerate: string;
}): { stream: MediaStream | null; error: string | null } {
  const { active, deviceId, resolution, framerate } = opts;
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let acquired: MediaStream | null = null;
    setError(null);
    navigator.mediaDevices
      .getUserMedia({ video: buildVideoCaptureConstraints(resolution, framerate, '720p', deviceId) })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        acquired = s;
        setStream(s);
      })
      .catch(() => {
        if (!cancelled) setError('Could not open the camera.');
      });
    return () => {
      cancelled = true;
      acquired?.getTracks().forEach((t) => t.stop());
      setStream(null);
    };
  }, [active, deviceId, resolution, framerate]);

  return { stream, error };
}
