import { readSetting, store, writeSetting } from './settings';
import { playCue } from './sfx';

/** The right-click toggle: the one way to trust someone who has never sent you anything. */
export function toggleTrustedSender(userId: string, displayName: string): void {
  if (store.getAutoAcceptUsers().some((u) => u.userId === userId)) store.removeAutoAcceptUser(userId);
  else store.addAutoAcceptUser(userId, displayName);
}

/** Adds or removes a Trusted Folder Viewer. */
export function toggleTrustedViewer(userId: string, displayName: string): void {
  const stored = readSetting('trustedFolderViewers');
  const viewers = Array.isArray(stored) ? stored : [];
  writeSetting(
    'trustedFolderViewers',
    viewers.some((v) => v.userId === userId) ? viewers.filter((v) => v.userId !== userId) : [...viewers, { userId, displayName }],
  );
}

/** Silences or unsilences one user's soundboard for this client alone; their clips still sync. */
export function toggleLocalSoundboardMute(userId: string): void {
  const muted = readSetting('soundboardMutedUsers');
  writeSetting('soundboardMutedUsers', muted.includes(userId) ? muted.filter((id) => id !== userId) : [...muted, userId]);
  playCue('mute-other');
}
