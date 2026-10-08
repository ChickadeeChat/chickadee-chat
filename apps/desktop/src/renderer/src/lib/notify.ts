import type { PersistedSettings } from '@chickadee/shared';

import { readSetting } from './settings';

export type NotifyKind = 'mention' | 'whisper' | 'transfer' | 'presence' | 'shared-folder';

/** Each kind's own switch, resolved here so a call site names a kind and nothing else. */
const NOTIFY_SETTING: Record<NotifyKind, keyof PersistedSettings> = {
  mention: 'notifyMentions',
  whisper: 'notifyWhispers',
  transfer: 'notifyTransfers',
  presence: 'presenceNotifyEnabled',
  'shared-folder': 'notifySharedFolder',
};

/**
 * Desktop notifications for events the in-app UI can't surface because the
 * window isn't focused — file-transfer offers/auto-accepted starts, someone
 * arriving in your room, and being mentioned in chat. Main grants the
 * 'notifications' permission (GRANTED_PERMISSIONS) and sets the Windows
 * AppUserModelID, so packaged builds render native toasts. Failure is always a
 * silent no-op — the in-app cue (transfer tray / modal, presence pulse) remains
 * the real feedback.
 *
 * Every switch is resolved HERE — Do Not Disturb, then the kind's own setting —
 * rather than at the four call sites, so a new toast can't be added that
 * quietly ignores either: the same reason playCue owns the cue toggles and
 * useChat owns the chatEnabled gate. Focus is deliberately NOT resolved
 * here; it stays with the caller, which knows whether its in-app cue is
 * visible. Returns whether it showed, mirroring playCue.
 */
export function notify(kind: NotifyKind, title: string, body: string): boolean {
  if (readSetting('status') === 'dnd') return false;
  if (!readSetting(NOTIFY_SETTING[kind])) return false;
  try {
    // Windows only dismisses a clicked toast; bringing the app forward is ours to do.
    new Notification(title, { body }).onclick = () => window.chickadee?.windowControls.reveal();
  } catch {
    return false;
  }
  return true;
}
