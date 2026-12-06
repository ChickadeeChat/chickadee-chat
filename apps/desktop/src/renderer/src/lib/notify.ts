import type { PersistedSettings } from '@chickadee/shared';

import { readSetting } from './settings';

export type NotifyKind = 'mention' | 'whisper' | 'transfer' | 'presence' | 'shared-folder' | 'muted-talk';

/** Each kind's own switch, resolved here so a call site names a kind and nothing else. */
const NOTIFY_SETTING: Record<NotifyKind, keyof PersistedSettings> = {
  mention: 'notifyMentions',
  whisper: 'notifyWhispers',
  transfer: 'notifyTransfers',
  presence: 'presenceNotifyEnabled',
  'shared-folder': 'notifySharedFolder',
  'muted-talk': 'notifyMutedTalk',
};

/**
 * Desktop notifications for events the in-app UI can't surface because the
 * window isn't focused: file-transfer offers, auto-accepted starts and failed
 * saves, someone arriving in your room, a shared-folder download, talking into a muted mic, and being mentioned or whispered in chat. Main shows them (an
 * Electron Notification under the Windows AppUserModelID) and reveals the
 * window on a click. Failure is always a silent no-op: the in-app cue
 * (transfer tray / modal, presence pulse) remains the real feedback.
 *
 * Every switch is resolved HERE (Do Not Disturb, then the kind's own setting)
 * rather than at the call sites, so a new toast can't be added that quietly
 * ignores either: the same reason playCue owns the cue toggles and useChat
 * owns the chatEnabled gate. Focus is deliberately NOT resolved here; it stays
 * with the caller, which knows whether its in-app cue is visible. Returns
 * whether it showed, mirroring playCue.
 *
 * `named` gives the toast an `id`, under which `notifications.close` withdraws
 * it and a click, a press on one of its `actions` or a `reply` (the inline reply
 * box's placeholder) arrives on `notifications.onAction`. `silent` drops
 * Windows' own sound, for a toast whose in-app cue already played.
 */
export function notify(
  kind: NotifyKind,
  title: string,
  body: string,
  named?: { id: string; actions?: string[]; reply?: string; silent?: boolean },
): boolean {
  if (readSetting('status') === 'dnd') return false;
  if (!readSetting(NOTIFY_SETTING[kind])) return false;
  const bridge = window.chickadee?.notifications;
  if (!bridge) return false;
  bridge.show({ title, body, ...named });
  return true;
}
