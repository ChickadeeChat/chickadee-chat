import { useEffect } from 'react';
import type { SetMirror } from '../lib/localPeer';
import { useSetting } from './useSetting';

export interface ProfileSyncArgs {
  setMirror: SetMirror;
}

export interface ProfileSync {
  localAvatarUrl: string | null;
  localAccentColor: string;
}

/**
 * This client's own profile attributes, each set on the Local Peer from its
 * stored value, so every writer reaches the Space: the Profile and Chat tabs,
 * Reset and Import. The name among them, so a rename needs no new socket. Keyed on the value, which is safe only because the Local
 * Peer never sends again what a join carried: avatar and accent re-fan the whole
 * Peer across the Space.
 */
export function useProfileSync({ setMirror }: ProfileSyncArgs): ProfileSync {
  const [localAvatarUrl] = useSetting('avatarDataUrl');
  const [localVoicePreference] = useSetting('voicePreference');
  const [localAccentColor] = useSetting('accentColor');
  const [displayName] = useSetting('displayName');

  useEffect(() => setMirror('avatar-state', { avatarDataUrl: localAvatarUrl }), [localAvatarUrl, setMirror]);
  useEffect(() => setMirror('voice-state', { voicePreference: localVoicePreference }), [localVoicePreference, setMirror]);
  useEffect(() => setMirror('accent-state', { accentColor: localAccentColor }), [localAccentColor, setMirror]);
  useEffect(() => setMirror('name-state', { displayName }), [displayName, setMirror]);

  return { localAvatarUrl, localAccentColor };
}
