import type { TabId } from './types';

// Every Settings section and row, declared once: the tabs render this text and
// the sidebar lists these sections, so neither can drift from the other.

export const TAB_LABELS: Record<TabId, string> = {
  profile: 'My Profile', audio: 'Voice & Audio', video: 'Video',
  sfx: 'Sound Effects', chat: 'Chat', reactions: 'Reactions', ui: 'User Interface',
  app: 'App Settings', keybindings: 'Keybindings', soundboard: 'Soundboard',
  connection: 'Connection', notifications: 'Notifications', files: 'File Sharing',
};

interface SectionDef {
  id: string;
  title: string;
}

/** Each tab's sections in the order the tab draws them. */
export const SECTIONS = {
  profile: [
    { id: 'section-identity', title: 'Identity' },
    { id: 'section-status', title: 'Status & Presence' },
  ],
  audio: [
    { id: 'section-devices', title: 'Devices' },
    { id: 'section-input-mode', title: 'Input Mode' },
    { id: 'section-processing', title: 'Processing' },
    { id: 'section-voice-quality', title: 'Voice Quality' },
    { id: 'section-default-states', title: 'Default States' },
    { id: 'section-audio-keybindings', title: 'Keybindings' },
  ],
  video: [
    { id: 'section-video-quality', title: 'Video Upload Bandwidth' },
    { id: 'section-screen-share', title: 'Screen Share' },
    { id: 'section-camera', title: 'Camera' },
    { id: 'section-video-keybindings', title: 'Keybindings' },
  ],
  sfx: [],
  soundboard: [
    { id: 'section-soundboard-general', title: 'General' },
    { id: 'section-soundboard-appearance', title: 'Tile Appearance' },
    { id: 'section-soundboard-catalog', title: 'Sound Catalog' },
    { id: 'section-soundboard-storage', title: 'Storage' },
    { id: 'section-soundboard-keybindings', title: 'Keybindings' },
  ],
  chat: [
    { id: 'section-chat-settings', title: 'Chat' },
    { id: 'section-chat-images', title: 'Images' },
    { id: 'section-chat-emojis', title: 'Emojis' },
    { id: 'section-chat-history', title: 'History' },
    { id: 'section-chat-tts', title: 'Text-to-Speech' },
    { id: 'section-chat-keybindings', title: 'Keybindings' },
  ],
  reactions: [],
  files: [
    { id: 'section-files-receiving', title: 'Receiving Files' },
    { id: 'section-files-shared', title: 'Shared Folder' },
    { id: 'section-files-limits', title: 'Speed Limits' },
  ],
  notifications: [
    { id: 'section-notify-desktop', title: 'Desktop notifications' },
    { id: 'section-notify-arrivals', title: 'Arrivals, in the app' },
  ],
  keybindings: [
    { id: 'section-kb-midi', title: 'MIDI' },
    { id: 'section-kb-voice', title: 'Voice & Audio' },
    { id: 'section-kb-video', title: 'Video' },
    { id: 'section-kb-chat', title: 'Chat' },
    { id: 'section-kb-window', title: 'Window' },
    { id: 'section-kb-soundboard', title: 'Soundboard' },
    { id: 'section-kb-soundboard-groups', title: 'Sound Groups' },
    { id: 'section-kb-builtin', title: 'Built-in Shortcuts' },
  ],
  ui: [
    { id: 'section-ui-appearance', title: 'Appearance' },
    { id: 'section-ui-display', title: 'Display & Motion' },
    { id: 'section-ui-panels', title: 'Side Panels' },
  ],
  connection: [
    { id: 'section-connection-status', title: 'Status' },
    { id: 'section-connection-override', title: 'Use a different signaling server' },
    { id: 'section-connection-host', title: 'Host a signaling server' },
  ],
  app: [
    { id: 'section-app-window', title: 'Startup & Window' },
    { id: 'section-app-backup', title: 'Backup & Restore' },
    { id: 'section-app-reset', title: 'Reset' },
  ],
} as const satisfies Record<TabId, readonly SectionDef[]>;

export type SectionId = (typeof SECTIONS)[TabId][number]['id'];

const SECTION_LISTS: readonly (readonly SectionDef[])[] = Object.values(SECTIONS);
const TITLES = new Map(SECTION_LISTS.flatMap((list) => list.map((s) => [s.id, s.title] as const)));

export function sectionTitle(id: string): string | undefined {
  return TITLES.get(id);
}

export interface SettingsRowDef {
  tab: TabId;
  section?: SectionId;
  label: string;
  /** What the row shows in its usual state; a tab passes its own hint only where state replaces or adds to it. */
  hint?: string;
}

/**
 * One entry per row a tab draws, named after the setting it changes, or for what
 * it does when it changes none. A row drawn in two tabs is declared once, homed
 * where search should land. Rows listing items (positions, groups, Spaces,
 * addresses) and rows shown only in a passing state keep their text inline.
 */
export const ROWS = {
  displayName: { tab: 'profile', section: 'section-identity', label: 'Display Name' },
  avatarDataUrl: { tab: 'profile', section: 'section-identity', label: 'Avatar' },
  accentColor: { tab: 'profile', section: 'section-identity', label: 'User Accent Color', hint: 'Avatar ring and speaking glow color.' },
  rememberRecentStatuses: { tab: 'profile', section: 'section-status', label: 'Remember recent statuses', hint: 'Offer previously used statuses as quick one-tap choices.' },
  autoIdleMinutes: { tab: 'profile', section: 'section-status', label: 'Go idle automatically', hint: 'Automatically sets status to Idle after inactivity. Manual status and Do Not Disturb are preserved.' },

  inputDeviceId: { tab: 'audio', section: 'section-devices', label: 'Input device (microphone)', hint: 'Select your active microphone.' },
  micVolume: { tab: 'audio', section: 'section-devices', label: 'Mic volume', hint: 'Input level for your microphone. Values above 100% boost gain.' },
  outputDeviceId: { tab: 'audio', section: 'section-devices', label: 'Output device (speakers)', hint: 'Select your speakers or headphones.' },
  outputVolume: { tab: 'audio', section: 'section-devices', label: 'Output volume', hint: 'Master volume for incoming audio. Values above 100% may distort.' },
  inputMode: { tab: 'audio', section: 'section-input-mode', label: 'How your mic transmits', hint: 'Voice: opens when speaking. Push-to-Talk: key press required.' },
  vadThreshold: { tab: 'audio', section: 'section-input-mode', label: 'Voice threshold', hint: 'Minimum microphone volume required to transmit.' },
  vadReleaseMs: { tab: 'audio', section: 'section-input-mode', label: 'Voice hold time', hint: 'Duration mic stays open after speaking ends.' },
  pttReleaseMs: { tab: 'audio', section: 'section-input-mode', label: 'Release delay', hint: 'Keeps the mic open briefly after releasing the key.' },
  noiseSuppression: { tab: 'audio', section: 'section-processing', label: 'Noise suppression', hint: 'Removes steady background noise while speaking.' },
  echoCancellation: { tab: 'audio', section: 'section-processing', label: 'Echo cancellation', hint: 'Prevents mic from picking up speaker audio. Disable if using headphones.' },
  autoGainControl: { tab: 'audio', section: 'section-processing', label: 'Automatic gain control', hint: 'Automatically adjusts mic volume to a consistent level.' },
  normalizeVoices: { tab: 'audio', section: 'section-processing', label: 'Normalize voices', hint: 'Auto-levels incoming audio. Boosts quiet users, tames loud ones.' },
  audioQuality: { tab: 'audio', section: 'section-voice-quality', label: 'Quality', hint: 'Caps voice bitrate for sent and received audio.' },
  startMuted: { tab: 'audio', section: 'section-default-states', label: 'Start muted', hint: 'Mute your microphone on startup.' },
  startDeafened: { tab: 'audio', section: 'section-default-states', label: 'Start deafened', hint: 'Deafen incoming audio on startup.' },

  uploadBandwidth: { tab: 'video', section: 'section-video-quality', label: 'Upload bandwidth', hint: 'Sets your per-stream bitrate and total upload limit across viewers.' },
  videoQuality: { tab: 'video', section: 'section-video-quality', label: 'Per-stream bitrate', hint: 'Maximum bitrate for a single stage stream.' },
  uploadBudgetMbps: { tab: 'video', section: 'section-video-quality', label: 'Total upload limit', hint: 'Maximum total upload bandwidth for your stage stream.' },
  screenResolution: { tab: 'video', section: 'section-screen-share', label: 'Max resolution' },
  screenFramerate: { tab: 'video', section: 'section-screen-share', label: 'Max framerate' },
  screenShareAudio: { tab: 'video', section: 'section-screen-share', label: 'Share system / game audio', hint: 'Default picker selection. Full screens capture all system audio; windows capture only their own sound.' },
  cameraDeviceId: { tab: 'video', section: 'section-camera', label: 'Camera', hint: 'Which camera to send. System Default is whatever Windows picks.' },
  cameraPreview: { tab: 'video', section: 'section-camera', label: 'Preview', hint: 'Preview your camera locally to check framing before sharing.' },
  cameraResolution: { tab: 'video', section: 'section-camera', label: 'Resolution' },
  cameraFramerate: { tab: 'video', section: 'section-camera', label: 'Framerate' },

  sfxEnabled: { tab: 'sfx', label: 'Sound effects', hint: 'Enable or disable all audio cues.' },
  sfxVolume: { tab: 'sfx', label: 'SFX volume', hint: 'Sound effects volume.' },
  sfxJoinLeaveEnabled: { tab: 'sfx', label: 'Someone joins', hint: 'Plays when you or anyone else arrives in your room.' },
  sfxLeaveEnabled: { tab: 'sfx', label: 'Someone leaves', hint: 'Plays when you or anyone else leaves your room.' },
  sfxSpaceJoinEnabled: { tab: 'sfx', label: 'Join Space', hint: 'Plays when you connect to or switch Spaces.' },
  sfxSpaceLeaveEnabled: { tab: 'sfx', label: 'Leave Space', hint: 'Plays when you leave a Space.' },
  sfxMuteEnabled: { tab: 'sfx', label: 'Mic mute / unmute', hint: 'Plays when toggling mic mute, or pressing Push-to-Talk while muted.' },
  sfxMuteOtherEnabled: { tab: 'sfx', label: 'Mute / unmute others', hint: 'Plays when silencing/unsilencing others.' },
  sfxTransmitEnabled: { tab: 'sfx', label: 'Transmission start / stop', hint: 'Plays when mic opens or closes.' },
  sfxChatEnabled: { tab: 'sfx', label: 'Chat messages', hint: 'Plays on incoming chat messages.' },
  sfxDeafenEnabled: { tab: 'sfx', label: 'Deafen / undeafen', hint: 'Plays when toggling deafen.' },
  sfxModerationEnabled: { tab: 'sfx', label: 'Moderation & Space events', hint: 'Plays on kicks, bans, locks, or ownership transfers.' },
  sfxSpotlightEnabled: { tab: 'sfx', label: 'Stage spotlight', hint: 'Plays when someone claims or loses the camera stage spotlight.' },
  sfxScreenShareEnabled: { tab: 'sfx', label: 'Screen sharing', hint: 'Plays when a screen share starts or stops.' },
  sfxTransferEnabled: { tab: 'sfx', label: 'File transfers', hint: 'Plays when a file transfer finishes or fails.' },
  sfxSharedFolderEnabled: { tab: 'sfx', label: 'Shared folder downloads', hint: 'Plays when someone starts downloading from your shared folder.' },
  sfxConnectionEnabled: { tab: 'sfx', label: 'Connection health', hint: "Plays when a peer's connection degrades, fails, or recovers." },

  soundboardEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Enable Soundboard', hint: 'Hear and play soundboard clips, and enable background sync.' },
  soundboardButtonEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Show Soundboard button', hint: 'Show the Soundboard button in the title bar.' },
  soundboardVolume: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Soundboard volume', hint: 'Playback volume for triggered clips.' },
  soundboardPresetsEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Preset sounds', hint: 'Show the bundled preset clips.' },
  soundboardCustomEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Custom sounds', hint: 'Play and share custom sound clips. Turning off restricts playback to presets.' },
  soundboardShowPeerSounds: { tab: 'soundboard', section: 'section-soundboard-general', label: "Other users' sounds", hint: 'Show clips shared by other users in the panel. Sounds remain audible.' },
  soundboardIconsEnabled: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Tile icons', hint: 'Show an icon on every soundboard tile.' },
  soundboardLabelsEnabled: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Tile labels', hint: 'Show the sound name on every soundboard tile.' },
  soundboardColorSource: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Tile colors', hint: 'Set tile color per clip, or per position.' },
  soundboardKeybindDisplay: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Show trigger keys', hint: 'Show keybinds on tiles in place of the icon or name.' },
  soundboardShowPeerIcons: { tab: 'soundboard', section: 'section-soundboard-appearance', label: "Other users' tile icons", hint: 'Show icons on clips shared by other users.' },
  soundboardShowPeerLabels: { tab: 'soundboard', section: 'section-soundboard-appearance', label: "Other users' tile labels", hint: 'Show sound names on clips shared by other users.' },
  soundboardShowPeerColors: { tab: 'soundboard', section: 'section-soundboard-appearance', label: "Other users' tile colors", hint: 'Show colors chosen by other users on their clips.' },
  soundStorage: { tab: 'soundboard', section: 'section-soundboard-storage', label: 'Sound storage' },

  chatEnabled: { tab: 'chat', section: 'section-chat-settings', label: 'Enable Chat', hint: 'Enable room text chat. Disabling hides the chat panel and stops incoming message processing.' },
  chatFontSize: { tab: 'chat', section: 'section-chat-settings', label: 'Chat Font Size', hint: 'Text size for chat messages and the input field.' },
  chatShowAvatars: { tab: 'chat', section: 'section-chat-settings', label: 'Show avatars', hint: 'Show avatars beside message groups.' },
  chatSpellCheck: { tab: 'chat', section: 'section-chat-settings', label: 'Spell check', hint: 'Highlight misspelled words in the chat input using your system language dictionary.' },
  chatImageDownload: { tab: 'chat', section: 'section-chat-images', label: 'Download images', hint: 'Images come straight from whoever posted them, so they have to still be in the room.' },
  imageStorage: { tab: 'chat', section: 'section-chat-images', label: 'Image storage' },
  customEmojis: { tab: 'chat', section: 'section-chat-emojis', label: 'Favorite Emojis', hint: 'Custom emojis pinned to the top of your emoji picker.' },
  chatHistoryPersist: { tab: 'chat', section: 'section-chat-history', label: 'Keep chat history', hint: 'Save messages across room switches and restarts.' },
  savedMessages: { tab: 'chat', section: 'section-chat-history', label: 'Saved messages' },
  chatTtsEnabled: { tab: 'chat', section: 'section-chat-tts', label: 'Read messages aloud (Text-to-Speech)', hint: 'Speaks new chat messages aloud.' },
  chatTtsSpeakOwnMessages: { tab: 'chat', section: 'section-chat-tts', label: 'Speak own messages', hint: 'Also reads messages you send.' },
  chatTtsSpeakWhenFocused: { tab: 'chat', section: 'section-chat-tts', label: 'Speak while focused', hint: 'Otherwise only reads while unfocused.' },
  chatTtsSpeakName: { tab: 'chat', section: 'section-chat-tts', label: "Speak sender's name", hint: 'Reads "[name] says" before messages.' },
  voicePreference: { tab: 'chat', section: 'section-chat-tts', label: 'My chat voice', hint: 'Voice heard by other users when reading your messages aloud.' },

  reactionsEnabled: { tab: 'reactions', label: 'Enable reactions', hint: 'See floating emoji reactions from others and send your own.' },
  reactionsButtonEnabled: { tab: 'reactions', label: 'Show React button', hint: 'Show the React button in the control bar.' },
  reactionsUseFavorites: { tab: 'reactions', label: 'Use Chat Favorites', hint: 'Use Chat Favorite Emojis for quick reactions.' },
  quickReactions: { tab: 'reactions', label: 'Quick Reactions', hint: 'Up to 24 emojis shown in the quick reaction popover.' },

  incomingFiles: { tab: 'files', section: 'section-files-receiving', label: 'Who can send you files' },
  autoAcceptEnabled: { tab: 'files', section: 'section-files-receiving', label: 'Auto-accept files from Trusted File Senders', hint: 'Their files skip the prompt and save straight to the folder below.' },
  downloadDirectory: { tab: 'files', section: 'section-files-receiving', label: 'Save received files to', hint: 'Location for received files and default folder for save dialogs.' },
  askWhereToSave: { tab: 'files', section: 'section-files-receiving', label: 'Always ask where to save', hint: "Downloads from someone's shared folder ask for a folder each time instead of saving to the one above." },
  autoAcceptUsers: { tab: 'files', section: 'section-files-receiving', label: 'Trusted File Senders', hint: 'Files from these people are accepted automatically while auto-accept is on.' },
  sharedFolderEnabled: { tab: 'files', section: 'section-files-shared', label: 'Share a folder', hint: 'People you allow can browse it and download from it, straight from this computer, while you are online. Nothing is uploaded anywhere else.' },
  sharedFolderPath: { tab: 'files', section: 'section-files-shared', label: 'Folder' },
  sharedFolderIncludeHidden: { tab: 'files', section: 'section-files-shared', label: 'Include hidden files', hint: 'Files and folders whose names start with a dot, like .git or .env, are left out unless this is on.' },
  sharedFolderSpaces: { tab: 'files', section: 'section-files-shared', label: 'Who can browse it', hint: 'Set for each Space. At most two people download at once.' },
  trustedFolderViewers: { tab: 'files', section: 'section-files-shared', label: 'Trusted Folder Viewers', hint: 'In Spaces set to Trusted Folder Viewers, only these people can browse your folder.' },
  recentDownloads: { tab: 'files', section: 'section-files-shared', label: 'Recent downloads' },
  uploadLimitMbps: { tab: 'files', section: 'section-files-limits', label: 'Upload speed limit', hint: 'One budget shared by everything you upload, downloads from your shared folder included.' },
  downloadLimitMbps: { tab: 'files', section: 'section-files-limits', label: 'Download speed limit', hint: 'Files sent to you and downloads from shared folders arrive no faster than this. The sender does the slowing down.' },
  transferLimitScope: { tab: 'files', section: 'section-files-limits', label: 'Apply the limits', hint: 'While in a room keeps transfers from crowding your call, and lets them run at full speed otherwise.' },

  doNotDisturb: { tab: 'notifications', label: 'Do Not Disturb', hint: 'Managed from your avatar menu. Silences desktop notifications and incoming sounds while active. Mic cues and system alerts still play.' },
  notifyMentions: { tab: 'notifications', section: 'section-notify-desktop', label: 'Mentions', hint: 'When someone names you in chat.' },
  notifyTransfers: { tab: 'notifications', section: 'section-notify-desktop', label: 'File transfers', hint: "An incoming offer, or a Trusted File Sender's transfer starting." },
  notifySharedFolder: { tab: 'notifications', section: 'section-notify-desktop', label: 'Shared folder downloads', hint: 'Someone starting a download from your shared folder.' },
  presenceNotifyEnabled: { tab: 'notifications', section: 'section-notify-desktop', label: 'Someone arrives', hint: 'Notify when someone joins your room.' },
  badgeNotificationsEnabled: { tab: 'notifications', section: 'section-notify-desktop', label: 'Taskbar unread badge', hint: 'Unread count on the taskbar icon.' },
  presencePulseEnabled: { tab: 'notifications', section: 'section-notify-arrivals', label: 'Highlight arrivals', hint: "Briefly highlights the new arrival's row and tile." },
  presenceTtsEnabled: { tab: 'notifications', section: 'section-notify-arrivals', label: 'Read arrivals aloud', hint: 'Announce member arrivals using text-to-speech.' },

  midiEnabled: { tab: 'keybindings', section: 'section-kb-midi', label: 'MIDI input', hint: 'Use a MIDI controller for keybinds across the app.' },
  muteMode: { tab: 'keybindings', section: 'section-kb-voice', label: 'Mute mode', hint: 'Hold: muted while pressed. Toggle: press to mute/unmute.' },
  deafenMode: { tab: 'keybindings', section: 'section-kb-voice', label: 'Deafen mode', hint: 'Hold: deafened while pressed. Toggle: press to deafen/undeafen.' },
  pttMode: { tab: 'keybindings', section: 'section-kb-voice', label: 'Push-to-talk mode', hint: 'Hold: live while pressed. Toggle: press to mute/unmute.' },
  muteKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Mute key' },
  deafenKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Deafen key' },
  pushToTalkKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Push-to-talk key', hint: 'System-wide hotkey. Pick an unused key.' },
  leaveRoomKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Leave Room Key', hint: 'System-wide hotkey to disconnect from the active room.' },
  cameraKey: { tab: 'keybindings', section: 'section-kb-video', label: 'Camera Toggle Key', hint: 'System-wide hotkey to toggle camera.' },
  screenShareKey: { tab: 'keybindings', section: 'section-kb-video', label: 'Screen Share Toggle Key', hint: 'System-wide hotkey to toggle screen share.' },
  chatPanelKey: { tab: 'keybindings', section: 'section-kb-chat', label: 'Chat Panel Key', hint: 'Toggle the chat panel visibility.' },
  ttsToggleKey: { tab: 'keybindings', section: 'section-kb-chat', label: 'TTS Toggle Key', hint: 'Toggle the "Read messages aloud" setting.' },
  ttsStopKey: { tab: 'keybindings', section: 'section-kb-chat', label: 'TTS Stop Key', hint: 'Immediately stop reading the current message.' },
  compactModeKey: { tab: 'keybindings', section: 'section-kb-window', label: 'Compact Mode Key', hint: 'System-wide hotkey to toggle compact dock mode.' },
  soundboardPanelKey: { tab: 'keybindings', section: 'section-kb-soundboard', label: 'Soundboard Panel Key', hint: 'Toggle the soundboard panel visibility.' },
  soundboardHotkeysGlobal: { tab: 'keybindings', section: 'section-kb-soundboard', label: 'Trigger while other apps are focused', hint: 'Allow soundboard hotkeys to trigger while other apps are focused.' },
  shortcutChatSearch: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Chat search', hint: 'Toggle search in the chat panel.' },
  shortcutClose: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Close or cancel', hint: 'Close an open modal, menu, or lightbox, or exit fill-screen.' },
  shortcutSendMessage: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Send chat message', hint: 'Send the typed message in chat.' },
  shortcutNewLine: { tab: 'keybindings', section: 'section-kb-builtin', label: 'New line in chat', hint: 'Insert a line break without sending.' },
  shortcutMention: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Mention autocomplete', hint: 'Navigate and select user mentions in chat.' },
  shortcutFocusChat: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Focus chat input', hint: 'Focus the chat composer and open chat panel.' },
  shortcutSettings: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Open or close Settings', hint: 'Open or close the settings modal.' },
  shortcutFillScreen: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Toggle fill-screen', hint: 'Toggle fill-screen when watching a stream.' },

  theme: { tab: 'ui', section: 'section-ui-appearance', label: 'Theme', hint: 'Application color theme.' },
  useSpaceUiAccentColor: { tab: 'ui', section: 'section-ui-appearance', label: 'Use Space’s UI Accent Color', hint: "Use the active Space's accent in the main window. Settings keeps your personal color." },
  uiAccentColor: { tab: 'ui', section: 'section-ui-appearance', label: 'UI Accent Color', hint: 'Your personal accent color, always applied in Settings.' },
  uiScale: { tab: 'ui', section: 'section-ui-display', label: 'UI Scale', hint: 'Adjust overall application size.' },
  motionPreference: { tab: 'ui', section: 'section-ui-display', label: 'Motion', hint: 'Reduced minimizes motion effects. System follows Windows animation settings.' },
  hideSpaceBanner: { tab: 'ui', section: 'section-ui-display', label: 'Hide space banner image', hint: 'Show a compact, text-only space header, and drop the banner thumbnails from the space switcher.' },
  alwaysShowSharedFolderButton: { tab: 'ui', section: 'section-ui-display', label: 'Always show shared folder buttons', hint: 'People sharing a folder with you keep a folder button on their row in USERS. Off shows it only on hover.' },
  chatPosition: { tab: 'ui', section: 'section-ui-panels', label: 'Chat panel position', hint: 'Dock the room chat panel to the left or right of the room.' },
  soundboardPosition: { tab: 'ui', section: 'section-ui-panels', label: 'Soundboard panel position', hint: 'Dock the soundboard panel to the left or right of the room.' },
  swapSidePanels: { tab: 'ui', section: 'section-ui-panels', label: 'Swap Chat and Soundboard panels', hint: 'Swap position of panels.' },

  signalingServer: { tab: 'connection', section: 'section-connection-status', label: 'Signaling server', hint: 'Used for connection setup. Media and files stream directly between peers.' },
  backupSignalingServers: { tab: 'connection', section: 'section-connection-status', label: 'Backup signaling servers', hint: 'Tried automatically if the primary server is unreachable. Configured in Space Settings.' },
  // Deliberately NOT "Signaling server for {name}": the setting is per Space, but
  // a bare name in a label reads as an acronym, so the name goes into the hint.
  spaceSignalingServer: { tab: 'connection', section: 'section-connection-override', label: 'Signaling server for this Space' },
  hostSignaling: { tab: 'connection', section: 'section-connection-host', label: 'Host a signaling server on this PC', hint: 'Run a local signaling server on this PC for your group during outages.' },

  launchOnStartup: { tab: 'app', section: 'section-app-window', label: 'Launch on startup', hint: 'Start app when Windows boots.' },
  startMinimized: { tab: 'app', section: 'section-app-window', label: 'Start minimized', hint: 'Opens minimized to the taskbar on launch without taking focus.' },
  closeBehavior: { tab: 'app', section: 'section-app-window', label: 'When closing the window', hint: 'Minimize to tray keeps voice connected.' },
  alwaysOnTop: { tab: 'app', section: 'section-app-window', label: 'Always on top', hint: 'Pin window above other apps.' },
  rememberWindowBounds: { tab: 'app', section: 'section-app-window', label: 'Remember window size & position', hint: 'Reopen the app where you left it.' },
  backupSettings: { tab: 'app', section: 'section-app-backup', label: 'Back up settings', hint: 'Export preferences, keybinds, profile, and Spaces to a file. Device and local machine settings are not included.' },
  resetLayout: { tab: 'app', section: 'section-app-reset', label: 'Reset layout & sizes', hint: 'Recenter the window and restore the sidebar and panels to default sizes.' },
  peerVolumes: { tab: 'app', section: 'section-app-reset', label: 'Per-person volumes' },
  resetSettings: { tab: 'app', section: 'section-app-reset', label: 'Reset Application Settings', hint: 'Restore settings to defaults. Profiles and Spaces are preserved.' },
} satisfies Record<string, SettingsRowDef>;
