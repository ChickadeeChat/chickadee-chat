import { useCallback, useState } from 'react';
import type { ClientMessage } from '@chickadee/shared';
import { store } from '../lib/settings';
import { useSetting } from './useSetting';
import type { ConnectionStatus } from './useSignaling';

export interface ProfileActionsArgs {
  status: ConnectionStatus;
  send: (message: ClientMessage) => void;
}

export interface ProfileActions {
  localAvatarUrl: string | null;
  localVoicePreference: string;
  localAccentColor: string;
  handleSaveAvatar: (dataUrl: string | null) => void;
  applyVoicePreference: (pref: string) => void;
  handleSaveAccent: (color: string) => void;
}

/**
 * This client's own profile attributes and the mirrors that sync them. Each
 * rides its own space-wide `*-state` message, so the local write and the send
 * belong together — the store is the immediate ground truth and the signaling
 * copy lags one round-trip.
 */
export function useProfileActions(args: ProfileActionsArgs): ProfileActions {
  const { status, send } = args;

  const [localAvatarUrl, setLocalAvatarUrl] = useState<string | null>(() => store.getAvatarDataUrl());
  const [localVoicePreference, setLocalVoicePreference] = useSetting('voicePreference');
  const [localAccentColor, setLocalAccentColor] = useState(() => store.getAccentColor());

  const handleSaveAvatar = useCallback(
    (dataUrl: string | null) => {
      setLocalAvatarUrl(dataUrl);
      store.setAvatarDataUrl(dataUrl);
      if (status === 'connected') {
        send({ type: 'avatar-state', avatarDataUrl: dataUrl });
      }
    },
    [status, send],
  );

  const applyVoicePreference = useCallback(
    (pref: string) => {
      setLocalVoicePreference(pref);
      // Tell the room how to read our chat aloud (live update; also sent in join + on reconnect).
      if (status === 'connected') {
        send({ type: 'voice-state', voicePreference: pref });
      }
    },
    [status, send, setLocalVoicePreference],
  );

  const handleSaveAccent = useCallback(
    (color: string) => {
      setLocalAccentColor(color);
      store.setAccentColor(color);
      // Sync our accent color space-wide so everyone recolors our tile/sidebar entry.
      if (status === 'connected') {
        send({ type: 'accent-state', accentColor: color });
      }
    },
    [status, send],
  );

  return {
    localAvatarUrl,
    localVoicePreference,
    localAccentColor,
    handleSaveAvatar,
    applyVoicePreference,
    handleSaveAccent,
  };
}
