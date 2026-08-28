import { useCallback, useRef } from 'react';
import { useSetting } from '../hooks/useSetting';
import { playSfx } from '../lib/sfx';

export interface SfxSettings {
  sfxEnabled: boolean;
  applySfxEnabled: (on: boolean) => void;
  sfxVolume: number;
  applySfxVolume: (v: number) => void;
  /** The arrival cue (historic key name — it used to cover both directions). */
  sfxJoinLeaveEnabled: boolean;
  applySfxJoinLeaveEnabled: (on: boolean) => void;
  /** The departure cue; inherits sfxJoinLeaveEnabled until explicitly set. */
  sfxLeaveEnabled: boolean;
  applySfxLeaveEnabled: (on: boolean) => void;
  sfxMuteEnabled: boolean;
  applySfxMuteEnabled: (on: boolean) => void;
  sfxMuteOtherEnabled: boolean;
  applySfxMuteOtherEnabled: (on: boolean) => void;
  sfxTransmitEnabled: boolean;
  applySfxTransmitEnabled: (on: boolean) => void;
  sfxChatEnabled: boolean;
  applySfxChatEnabled: (on: boolean) => void;
  sfxDeafenEnabled: boolean;
  applySfxDeafenEnabled: (on: boolean) => void;
  sfxModerationEnabled: boolean;
  applySfxModerationEnabled: (on: boolean) => void;
  sfxSpotlightEnabled: boolean;
  applySfxSpotlightEnabled: (on: boolean) => void;
  sfxScreenShareEnabled: boolean;
  applySfxScreenShareEnabled: (on: boolean) => void;
  sfxTransferEnabled: boolean;
  applySfxTransferEnabled: (on: boolean) => void;
  sfxConnectionEnabled: boolean;
  applySfxConnectionEnabled: (on: boolean) => void;
  playMuteOtherCue: () => void;
}

// The persisted SFX toggles + volume, plus the "mute other" cue used when
// silencing a peer from a tile or the compact sidebar.
export function useSfxSettings(): SfxSettings {
  const [sfxEnabled, applySfxEnabled] = useSetting('sfxEnabled');
  const [sfxVolume, applySfxVolume] = useSetting('sfxVolume');
  const [sfxJoinLeaveEnabled, applySfxJoinLeaveEnabled] = useSetting('sfxJoinLeaveEnabled');
  const [sfxLeaveEnabled, applySfxLeaveEnabled] = useSetting('sfxLeaveEnabled');
  const [sfxMuteEnabled, applySfxMuteEnabled] = useSetting('sfxMuteEnabled');
  const [sfxMuteOtherEnabled, applySfxMuteOtherEnabled] = useSetting('sfxMuteOtherEnabled');
  const [sfxTransmitEnabled, applySfxTransmitEnabled] = useSetting('sfxTransmitEnabled');
  const [sfxChatEnabled, applySfxChatEnabled] = useSetting('sfxChatEnabled');
  const [sfxDeafenEnabled, applySfxDeafenEnabled] = useSetting('sfxDeafenEnabled');
  const [sfxModerationEnabled, applySfxModerationEnabled] = useSetting('sfxModerationEnabled');
  const [sfxSpotlightEnabled, applySfxSpotlightEnabled] = useSetting('sfxSpotlightEnabled');
  const [sfxScreenShareEnabled, applySfxScreenShareEnabled] = useSetting('sfxScreenShareEnabled');
  const [sfxTransferEnabled, applySfxTransferEnabled] = useSetting('sfxTransferEnabled');
  const [sfxConnectionEnabled, applySfxConnectionEnabled] = useSetting('sfxConnectionEnabled');

  // Live config read through a ref so the cue callback stays identity-stable
  // (deps []) — it's threaded into per-tile callbacks that must not churn.
  const muteOtherSfxRef = useRef({ enabled: false, on: true, volume: 0.25 });
  muteOtherSfxRef.current = { enabled: sfxEnabled, on: sfxMuteOtherEnabled, volume: sfxVolume };
  const playMuteOtherCue = useCallback(() => {
    const sfx = muteOtherSfxRef.current;
    if (sfx.enabled && sfx.on) playSfx('mute-other', sfx.volume);
  }, []);

  return {
    sfxEnabled,
    applySfxEnabled,
    sfxVolume,
    applySfxVolume,
    sfxJoinLeaveEnabled,
    applySfxJoinLeaveEnabled,
    sfxLeaveEnabled,
    applySfxLeaveEnabled,
    sfxMuteEnabled,
    applySfxMuteEnabled,
    sfxMuteOtherEnabled,
    applySfxMuteOtherEnabled,
    sfxTransmitEnabled,
    applySfxTransmitEnabled,
    sfxChatEnabled,
    applySfxChatEnabled,
    sfxDeafenEnabled,
    applySfxDeafenEnabled,
    sfxModerationEnabled,
    applySfxModerationEnabled,
    sfxSpotlightEnabled,
    applySfxSpotlightEnabled,
    sfxScreenShareEnabled,
    applySfxScreenShareEnabled,
    sfxTransferEnabled,
    applySfxTransferEnabled,
    sfxConnectionEnabled,
    applySfxConnectionEnabled,
    playMuteOtherCue,
  };
}
