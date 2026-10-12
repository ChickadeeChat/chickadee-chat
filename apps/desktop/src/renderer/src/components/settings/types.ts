import type { MediaDeviceOption } from '../../hooks/useMediaDevices';

export type TabId = 'profile' | 'audio' | 'video' | 'sfx' | 'chat' | 'reactions' | 'files' | 'notifications' | 'ui' | 'app' | 'keybindings' | 'soundboard' | 'connection';

export interface SettingsModalProps {
  inputDevices: MediaDeviceOption[];
  outputDevices: MediaDeviceOption[];
  videoInputDevices: MediaDeviceOption[];
  /** Clears every saved per-person voice AND screen-audio level, live maps included. */
  onResetPeerVolumes: () => void;
  initialTab?: string;
  initialSectionId?: string;
  /** Empty the live chat buffer alongside the stored logs. */
  onClearChatHistory: () => void;
  onClose: () => void;
  hasCamera?: boolean;
  /** The mesh camera is live; the Video tab's preview yields to it rather than opening a second handle. */
  cameraOn?: boolean;
  /** Owner of the active Space: the profile preview shows the crown the bar does. */
  isOwner?: boolean;
}
