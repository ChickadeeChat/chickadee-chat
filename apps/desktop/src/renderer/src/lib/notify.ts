/**
 * Desktop notifications for events the in-app UI can't surface because the
 * window isn't focused — file-transfer offers/auto-accepted starts, and someone
 * arriving in your room. Main grants the 'notifications' permission
 * (GRANTED_PERMISSIONS) and sets the Windows AppUserModelID, so packaged builds
 * render native toasts. Failure is always a silent no-op — the in-app cue
 * (transfer tray / modal, presence pulse) remains the real feedback.
 */
export function notify(title: string, body: string): void {
  try {
    new Notification(title, { body });
  } catch {
    // Notification API unavailable or blocked — nothing to do.
  }
}
