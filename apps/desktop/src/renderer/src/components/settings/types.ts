export type TabId = 'profile' | 'audio' | 'video' | 'sfx' | 'chat' | 'reactions' | 'files' | 'notifications' | 'ui' | 'app' | 'keybindings' | 'soundboard' | 'connection' | 'tts';

export interface SettingsModalProps {
  initialTab?: TabId;
  initialSection?: string;
  initialRow?: string;
  /** Empty the live chat buffer alongside the stored logs. */
  onClearChatHistory: () => void;
  onClose: () => void;
}
