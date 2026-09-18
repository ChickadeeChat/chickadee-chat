import { useEffect } from 'react';
import type { ClientMessage } from '@chickadee/shared';
import { onSettingChange } from '../lib/settings';
import { useSetting } from './useSetting';
import type { ConnectionStatus } from './useSignaling';

export interface ProfileSyncArgs {
  status: ConnectionStatus;
  send: (message: ClientMessage) => void;
}

export interface ProfileSync {
  localAvatarUrl: string | null;
  localVoicePreference: string;
  localAccentColor: string;
}

/**
 * This client's own profile attributes, each announced on its own space-wide
 * `*-state` message as it is written, whoever writes it: the Profile and Chat
 * tabs, Reset and Import. On the write rather than on the value, so connecting
 * never re-fans an avatar the join payload already carries; a change made while
 * disconnected rides the next join, or the mesh's re-announce after a reconnect.
 */
export function useProfileSync({ status, send }: ProfileSyncArgs): ProfileSync {
  const [localAvatarUrl] = useSetting('avatarDataUrl');
  const [localVoicePreference] = useSetting('voicePreference');
  const [localAccentColor] = useSetting('accentColor');

  useEffect(() => {
    if (status !== 'connected') return;
    const offs = [
      onSettingChange('avatarDataUrl', (avatarDataUrl) => send({ type: 'avatar-state', avatarDataUrl })),
      onSettingChange('voicePreference', (voicePreference) => send({ type: 'voice-state', voicePreference })),
      onSettingChange('accentColor', (accentColor) => send({ type: 'accent-state', accentColor })),
    ];
    return () => offs.forEach((off) => off());
  }, [status, send]);

  return { localAvatarUrl, localVoicePreference, localAccentColor };
}
