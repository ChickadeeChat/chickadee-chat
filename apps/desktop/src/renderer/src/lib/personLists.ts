import { useSetting } from '../hooks/useSetting';
import { readSetting, writeSetting } from './settings';
import { playCue } from './sfx';

function personList(key: 'autoAcceptUsers' | 'trustedFolderViewers') {
  const has = (userId: string): boolean => readSetting(key).some((p) => p.userId === userId);
  const add = (userId: string, displayName: string): void => {
    if (!has(userId)) writeSetting(key, [...readSetting(key), { userId, displayName }]);
  };
  const remove = (userId: string): void => writeSetting(key, readSetting(key).filter((p) => p.userId !== userId));
  return {
    has,
    useHas: (userId: string): boolean => useSetting(key, (people) => people.some((p) => p.userId === userId))[0],
    add,
    remove,
    toggle: (userId: string, displayName: string): void => (has(userId) ? remove(userId) : add(userId, displayName)),
  };
}

/** Trusted File Senders. Its `toggle` is the right-click way to trust someone who has never sent you anything. */
export const trustedSenders = personList('autoAcceptUsers');

export const trustedViewers = personList('trustedFolderViewers');

/** Silences or unsilences one user's soundboard (their clips still sync) or read-aloud, for this client alone. */
export function toggleMutedUser(key: 'soundboardMutedUsers' | 'chatTtsMutedUsers', userId: string): void {
  const muted = readSetting(key);
  writeSetting(key, muted.includes(userId) ? muted.filter((id) => id !== userId) : [...muted, userId]);
  playCue('mute-other');
}
