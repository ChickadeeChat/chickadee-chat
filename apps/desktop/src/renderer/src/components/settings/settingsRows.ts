import type { PersistedSettings } from '@chickadee/shared';
import { INPUT_MODE_LABELS } from '../../lib/inputModes';
import type { TabId } from './types';

// Every Settings section and row, declared once: the tabs render this text, the
// sidebar lists these sections, and search reads both, so none can drift.

export const TAB_LABELS: Record<TabId, string> = {
  profile: 'My profile', audio: 'Voice & audio', video: 'Video',
  sfx: 'Sound effects', chat: 'Chat', reactions: 'Reactions', ui: 'User interface',
  app: 'System', keybindings: 'Keybindings', soundboard: 'Soundboard',
  connection: 'Connection', notifications: 'Notifications', files: 'File sharing',
  tts: 'Text-to-speech',
};

type SettingKey = keyof PersistedSettings;

interface SectionDef {
  id: string;
  title: string;
  /** Makes the section a search result, for a composite control no row covers. */
  keywords?: readonly string[];
  /** The settings that composite control changes. */
  keys?: readonly SettingKey[];
}

/** Each tab's sections in the order the tab draws them. */
export const SECTIONS = {
  profile: [
    {
      id: 'section-profile',
      title: 'Identity',
      keywords: ['profile', 'custom status', 'status', 'away', 'afk', 'brb', 'mood', 'busy', 'message'],
      keys: ['customStatusEmoji', 'customStatusText', 'customStatusExpiresAt'],
    },
    { id: 'section-presence', title: 'Presence' },
    { id: 'section-playing', title: 'Playing status' },
  ],
  audio: [
    { id: 'section-devices', title: 'Devices' },
    { id: 'section-input-mode', title: 'Input mode' },
    { id: 'section-voice-quality', title: 'Voice quality' },
    { id: 'section-processing', title: 'Processing' },
    { id: 'section-default-states', title: 'Default states' },
    { id: 'section-audio-keybindings', title: 'Keybindings' },
  ],
  video: [
    { id: 'section-video-quality', title: 'Video upload bandwidth' },
    { id: 'section-screen-share', title: 'Screen share' },
    { id: 'section-camera', title: 'Camera' },
    { id: 'section-stage', title: 'Stage' },
    { id: 'section-video-keybindings', title: 'Keybindings' },
  ],
  sfx: [],
  soundboard: [
    { id: 'section-soundboard-general', title: 'General' },
    { id: 'section-soundboard-appearance', title: 'Tile appearance' },
    {
      id: 'section-soundboard-catalog',
      title: 'Sound catalog',
      keywords: ['sounds manager', 'add custom sounds', 'add sound', 'share sounds', 'share', 'unshare', 'active', 'inactive', 'groups', 'organize', 'manager', 'clips', 'custom'],
    },
    {
      id: 'section-soundboard-positions',
      title: 'Trigger positions',
      keywords: ['soundboard trigger keys', 'trigger keys', 'position', 'slot', 'clip', 'keybind', 'hotkey', 'bind', 'trigger', 'f1', 'launchpad', 'group', 'bank', 'midi', 'activate'],
      keys: ['soundboardHotkeys', 'soundboardMidiNotes', 'soundboardGroupHotkeys', 'soundboardGroupMidiNotes'],
    },
    { id: 'section-soundboard-storage', title: 'Storage' },
    { id: 'section-soundboard-keybindings', title: 'Keybindings' },
  ],
  chat: [
    { id: 'section-chat-settings', title: 'General' },
    { id: 'section-chat-whispers', title: 'Whispers' },
    { id: 'section-chat-images', title: 'Images' },
    { id: 'section-chat-emojis', title: 'Emojis' },
    { id: 'section-chat-history', title: 'History' },
    { id: 'section-chat-keybindings', title: 'Keybindings' },
  ],
  tts: [
    { id: 'section-tts-read', title: 'Read aloud' },
    { id: 'section-tts-speak', title: 'Speak for me' },
    { id: 'section-pronunciations', title: 'Pronunciations' },
    { id: 'section-tts-keybindings', title: 'Keybindings' },
  ],
  reactions: [],
  files: [
    { id: 'section-files-receiving', title: 'Receiving files' },
    { id: 'section-files-limits', title: 'Speed limits' },
    { id: 'section-files-shared', title: 'Shared folder' },
  ],
  notifications: [
    { id: 'section-notify-desktop', title: 'Desktop notifications' },
    { id: 'section-notify-arrivals', title: 'Arrivals, in the app' },
  ],
  keybindings: [
    { id: 'section-kb-voice', title: 'Voice & audio' },
    { id: 'section-kb-video', title: 'Video' },
    { id: 'section-kb-chat', title: 'Chat' },
    { id: 'section-kb-tts', title: 'Text-to-speech' },
    { id: 'section-kb-window', title: 'Window & status' },
    { id: 'section-kb-midi', title: 'MIDI' },
    {
      id: 'section-kb-soundboard',
      title: 'Soundboard',
      keywords: ['soundboard panel', 'panel', 'keybind', 'hotkey', 'bind', 'global', 'background'],
    },
    { id: 'section-kb-builtin', title: 'Built-in shortcuts', keywords: ['keyboard shortcuts', 'hotkeys'] },
  ],
  ui: [
    { id: 'section-ui-appearance', title: 'Appearance' },
    { id: 'section-ui-display', title: 'Display & motion' },
    { id: 'section-ui-layout', title: 'Layout' },
  ],
  connection: [
    { id: 'section-connection-status', title: 'Status' },
    { id: 'section-connection-host', title: 'Hosting on this PC' },
  ],
  app: [
    { id: 'section-app-window', title: 'Startup & window' },
    { id: 'section-app-backup', title: 'Backup & restore' },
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
  /** Its key in ROWS: the setting it changes, or what it does. */
  id: string;
  tab: TabId;
  section?: SectionId;
  label: string;
  /** What the row shows in its usual state; a tab passes its own hint only where state replaces or adds to it. */
  hint?: string;
  /** Search-only words: a name the row used to go by, slang, the parts of a composite control. */
  keywords?: readonly string[];
  /** The fixed key a built-in shortcut row shows read-only. */
  shortcut?: string;
  /** A segmented setting's option labels by value, in display order. */
  options?: Readonly<Record<string, string>>;
  /** Settings the row changes besides the one its id names. */
  keys?: readonly SettingKey[];
}

export const HOLD_TOGGLE_LABELS: Record<'hold' | 'toggle', string> = { hold: 'Hold', toggle: 'Toggle' };

/** Gives each declaration its key as `id`, typed as that key, so a row can read its own setting. */
function declareRows<T extends Record<string, Omit<SettingsRowDef, 'id'>>>(rows: T): { [K in keyof T]: T[K] & { id: K } } {
  return Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, { ...row, id }])) as { [K in keyof T]: T[K] & { id: K } };
}

/**
 * One entry per row a tab draws, named after the setting it changes, or for what
 * it does when it changes none. A row drawn in two tabs is declared once, homed
 * where search should land. Rows listing items (positions, groups, Spaces,
 * addresses) and rows shown only in a passing state keep their text inline.
 */
export const ROWS = declareRows({
  displayName: { tab: 'profile', section: 'section-profile', label: 'Display Name', keywords: ['name', 'username', 'handle'] },
  avatarDataUrl: { tab: 'profile', section: 'section-profile', label: 'Avatar', keywords: ['photo', 'picture', 'image', 'crop', 'pfp'] },
  accentColor: { tab: 'profile', section: 'section-profile', label: 'User Accent Color', hint: 'Avatar ring and speaking glow color.', keywords: ['accent', 'color', 'colour', 'theme', 'glow', 'ring', 'user accent', 'palette', 'swatch'] },
  playingStatus: { tab: 'profile', section: 'section-playing', label: "Share what I'm playing", hint: 'Shows "Playing" and the game under your name.', keywords: ['playing', 'game', 'gaming', 'activity', 'now playing', 'rich presence', 'status'] },
  playingAddedGames: { tab: 'profile', section: 'section-playing', label: 'Games on my list', hint: 'When one is running.', keywords: ['playing', 'game', 'running', 'list'] },
  playingSharedWindow: { tab: 'profile', section: 'section-playing', label: 'The window I share', hint: 'The program whose window you are sharing.', keywords: ['playing', 'game', 'screen share', 'window', 'stream'] },
  playingAutoDetect: { tab: 'profile', section: 'section-playing', label: 'Full-screen programs', hint: 'Any program that fills its screen for 30 seconds.', keywords: ['playing', 'game', 'detect', 'automatic', 'full screen', 'fullscreen'] },
  playingGames: { tab: 'profile', section: 'section-playing', label: 'My games', hint: 'Matched by program file. The name is what others see.', keywords: ['playing', 'game', 'games', 'add game', 'exe', 'rename'] },
  notGames: { tab: 'profile', section: 'section-playing', label: 'Not games', hint: 'Never named from a shared window or full screen.', keywords: ['playing', 'not a game', 'ignore', 'exclude'] },
  autoAwayMinutes: { tab: 'profile', section: 'section-presence', label: 'Set me Away automatically', hint: "Sets you to Away when you're not at your computer. A status you set yourself, and Do Not Disturb, stay.", keywords: ['auto away', 'idle', 'away', 'afk', 'automatic', 'inactive', 'status', 'timeout', 'minutes', 'presence'] },

  inputDeviceId: { tab: 'audio', section: 'section-devices', label: 'Input device (microphone)', hint: 'Select your active microphone.', keywords: ['microphone', 'mic', 'input', 'device', 'test microphone', 'test', 'check', 'hear myself', 'loopback', 'audio test'] },
  micVolume: { tab: 'audio', section: 'section-devices', label: 'Mic volume', hint: 'Input level for your microphone. Values above 100% boost gain.', keywords: ['gain', 'volume', 'boost', 'mic level'] },
  outputDeviceId: { tab: 'audio', section: 'section-devices', label: 'Output device (speakers)', hint: 'Select your speakers or headphones.', keywords: ['speaker', 'headphones', 'output', 'device', 'playback', 'test speakers', 'test', 'check', 'hear', 'sound', 'preview', 'audio test'] },
  outputVolume: { tab: 'audio', section: 'section-devices', label: 'Output volume', hint: 'Master volume for everything the app plays. Values above 100% may distort.', keywords: ['output', 'volume', 'speaker', 'playback', 'loudness', 'master'] },
  inputMode: { tab: 'audio', section: 'section-input-mode', label: 'How your mic transmits', hint: 'Voice: opens when speaking. Push-to-Talk: key press required.', options: INPUT_MODE_LABELS, keywords: ['input mode', 'ptt', 'push to talk', 'voice activation', 'vad', 'transmit'] },
  vadThreshold: { tab: 'audio', section: 'section-input-mode', label: 'Voice threshold', hint: 'Minimum microphone volume required to transmit.', keywords: ['sensitivity', 'vad', 'voice activation', 'gate'] },
  vadReleaseMs: { tab: 'audio', section: 'section-input-mode', label: 'Voice hold time', hint: 'Duration mic stays open after speaking ends.', keywords: ['vad', 'release', 'tail', 'linger'] },
  mutedTalkWarning: { tab: 'audio', section: 'section-input-mode', label: 'Warn when I talk while muted', hint: 'A cue and a toast when you speak into a muted mic.', keywords: ['muted', 'talking while muted', 'reminder', 'nudge', 'warning'] },
  pttReleaseMs: { tab: 'audio', section: 'section-input-mode', label: 'Release delay', hint: 'Keeps the mic open briefly after releasing the key.', keywords: ['push-to-talk release delay', 'ptt', 'push to talk', 'tail', 'cut off', 'clipped', 'hold', 'linger'] },
  noiseSuppression: { tab: 'audio', section: 'section-processing', label: 'Noise suppression', hint: 'Standard removes steady background noise. Strong also removes keyboard and mouse clicks, for a little CPU and delay.', options: { off: 'Off', standard: 'Standard', strong: 'Strong' }, keywords: ['noise', 'background', 'suppress', 'filter', 'processing', 'keyboard', 'typing', 'clicks', 'rnnoise'] },
  echoCancellation: { tab: 'audio', section: 'section-processing', label: 'Echo cancellation', hint: 'Keeps speaker sound out of your mic, games included. Disable if using headphones.', keywords: ['echo', 'feedback', 'cancellation', 'processing', 'game'] },
  autoGainControl: { tab: 'audio', section: 'section-processing', label: 'Automatic gain control', hint: 'Automatically adjusts mic volume to a consistent level.', keywords: ['auto gain control', 'agc', 'auto gain', 'automatic', 'level', 'processing'] },
  normalizeVoices: { tab: 'audio', section: 'section-processing', label: 'Normalize voices', hint: 'Auto-levels incoming audio. Boosts quiet users, tames loud ones.', keywords: ['normalize', 'normalise', 'level', 'loudness', 'compressor', 'auto level', 'quiet', 'loud', 'processing'] },
  audioQuality: { tab: 'audio', section: 'section-voice-quality', label: 'Quality', hint: 'Caps voice bitrate for sent and received audio.', keywords: ['audio quality', 'voice quality', 'bitrate', 'bandwidth', 'mono', 'stereo', 'high', 'medium', 'low'] },
  voicePack: { tab: 'tts', section: 'section-tts-speak', label: 'Voice pack', hint: 'About 100 MB, downloaded once. Higher-quality voices generated on your device; uses some CPU while speaking and about 300 MB of memory while in use.', keywords: ['tts', 'text to speech', 'voice', 'no mic', 'kitten', 'download', 'speak', 'voice pack', 'remove'] },
  speakForMe: { tab: 'tts', section: 'section-tts-speak', label: 'Speak for me', hint: 'Speaks your Room chat messages into the call for everyone, generated on your device.', keywords: ['tts', 'text to speech', 'voice', 'no mic', 'kitten', 'download', 'speak'] },
  speakForMeRate: { tab: 'tts', section: 'section-tts-speak', label: 'Speaking rate', hint: 'How fast your voice talks.', keywords: ['tts', 'text to speech', 'speak', 'speed', 'pace', 'fast', 'slow', 'rate'] },
  speakForMeOnlyMuted: { tab: 'tts', section: 'section-tts-speak', label: 'Only while muted', hint: "Speaks only while you're muted or have no mic.", keywords: ['tts', 'text to speech', 'speak', 'mute', 'muted', 'no mic', 'talk over'] },
  speakForMeHearSelf: { tab: 'tts', section: 'section-tts-speak', label: 'Hear my own messages', hint: 'Plays your spoken messages to you too, at your speech volume.', keywords: ['tts', 'text to speech', 'speak', 'monitor', 'hear myself', 'own'] },
  speakForMeVoice: { tab: 'tts', section: 'section-tts-speak', label: 'Your call voice', hint: 'Replaces your read-aloud voice for room messages.', keywords: ['tts', 'text to speech', 'voice', 'no mic', 'kitten', 'download', 'speak', 'female', 'male', 'test', 'custom', 'blend'] },
  customVoiceA: { tab: 'tts', section: 'section-tts-speak', label: 'Voice A', hint: 'One of the two voices in your Custom voice.', keywords: ['tts', 'text to speech', 'voice', 'custom', 'blend', 'mix', 'kitten'] },
  customVoiceB: { tab: 'tts', section: 'section-tts-speak', label: 'Voice B', hint: 'The other voice in your Custom voice.', keywords: ['tts', 'text to speech', 'voice', 'custom', 'blend', 'mix', 'kitten'] },
  customVoiceBlend: { tab: 'tts', section: 'section-tts-speak', label: 'Blend', hint: 'How much of each voice you hear.', keywords: ['tts', 'text to speech', 'voice', 'custom', 'blend', 'mix', 'kitten'] },
  startMuted: { tab: 'audio', section: 'section-default-states', label: 'Start muted', hint: 'Mute your microphone on startup.', keywords: ['launch', 'startup', 'mute', 'default', 'boot'] },
  startDeafened: { tab: 'audio', section: 'section-default-states', label: 'Start deafened', hint: 'Deafen and mute on startup.', keywords: ['launch', 'startup', 'deafen', 'default', 'boot'] },

  uploadBandwidth: { tab: 'video', section: 'section-video-quality', label: 'Upload bandwidth', hint: 'Sets your per-stream bitrate and total upload limit across viewers.', keywords: ['video upload bandwidth', 'quality', 'bitrate', 'data saver', 'cpu', 'performance', 'video', 'streaming', 'preset', 'upload'], keys: ['videoQuality', 'uploadBudgetMbps'] },
  videoQuality: { tab: 'video', section: 'section-video-quality', label: 'Per-stream bitrate', hint: 'Maximum bitrate for a single stage stream.', keywords: ['video quality', 'quality', 'custom'] },
  uploadBudgetMbps: { tab: 'video', section: 'section-video-quality', label: 'Total upload limit', hint: 'Maximum total upload bandwidth for your stage stream.', keywords: ['upload', 'bandwidth', 'budget', 'limit', 'mbps', 'bitrate', 'stage', 'spotlight', 'uplink', 'internet speed', 'custom', 'unlimited'] },
  screenResolution: { tab: 'video', section: 'section-screen-share', label: 'Max resolution', keywords: ['screen share quality', 'screen share', 'screen capture', 'quality'] },
  screenFramerate: { tab: 'video', section: 'section-screen-share', label: 'Max framerate', keywords: ['screen share', 'screen capture', 'fps'] },
  screenShareAudio: { tab: 'video', section: 'section-screen-share', label: 'Share system / game audio', hint: 'Default picker selection. Full screens capture all system audio; windows capture only their own sound.', keywords: ['screen share audio', 'screen share', 'audio', 'sound', 'system audio', 'game audio', 'loopback', 'echo', 'default'] },
  cameraDeviceId: { tab: 'video', section: 'section-camera', label: 'Camera', hint: 'Which camera to send. System Default is whatever Windows picks.', keywords: ['camera device', 'webcam', 'device', 'capture card', 'select', 'choose', 'which camera', 'input'] },
  cameraPreview: { tab: 'video', section: 'section-camera', label: 'Preview', hint: 'Preview your camera locally to check framing before sharing.', keywords: ['test camera', 'camera', 'webcam', 'test', 'check', 'framing', 'see myself', 'mirror'] },
  mirrorCamera: { tab: 'video', section: 'section-camera', label: 'Mirror my camera', hint: 'Only your own view. Others always see you unmirrored.', keywords: ['mirror', 'flip', 'reverse', 'selfie', 'camera', 'webcam', 'preview', 'self view'] },
  cameraResolution: { tab: 'video', section: 'section-camera', label: 'Resolution', keywords: ['camera resolution', 'camera', '720p', '1080p', '4k', 'quality'] },
  cameraFramerate: { tab: 'video', section: 'section-camera', label: 'Framerate', keywords: ['camera', 'fps'] },
  stagePopOut: { tab: 'video', section: 'section-stage', label: 'Open the stage in its own window', hint: 'When someone takes the stage. It never starts watching for you.', keywords: ['pop out', 'popout', 'window', 'second monitor', 'stage', 'screen share', 'detach'] },

  sfxEnabled: { tab: 'sfx', label: 'Enable sound effects', hint: 'Play audio cues for calls, chat and alerts.', keywords: ['sound effects', 'sfx', 'sounds', 'audio cues', 'beep', 'chime', 'notification'] },
  sfxVolume: { tab: 'sfx', label: 'SFX volume', hint: 'Sound effects volume.', keywords: ['sfx volume', 'sound effects volume', 'sounds'] },
  sfxSet: { tab: 'sfx', label: 'Sound set', hint: 'The style of every cue.', keywords: ['sound set', 'cue style', 'sound pack', 'aurora', 'arcade', 'kalimba', '8-bit', 'retro', 'chiptune', 'thumb piano'] },
  sfxJoinLeaveEnabled: { tab: 'sfx', label: 'Someone joins', hint: 'Plays when you or anyone else arrives in your room.', keywords: ['join & leave sounds', 'join', 'arrive', 'arrival', 'entered', 'chime', 'presence', 'someone joined'] },
  sfxLeaveEnabled: { tab: 'sfx', label: 'Someone leaves', hint: 'Plays when you or anyone else leaves your room.', keywords: ['join & leave sounds', 'leave', 'left', 'chime', 'presence'] },
  sfxSpaceJoinEnabled: { tab: 'sfx', label: 'Join Space', hint: 'Plays when you connect to or switch Spaces.', keywords: ['space join & leave sounds', 'switch', 'connect', 'chime'] },
  sfxSpaceLeaveEnabled: { tab: 'sfx', label: 'Leave Space', hint: 'Plays when you leave a Space.', keywords: ['space join & leave sounds', 'disconnect', 'chime'] },
  sfxMuteEnabled: { tab: 'sfx', label: 'Mic mute / unmute', hint: 'Plays when toggling mic mute, or talking while muted.' },
  sfxMuteOtherEnabled: { tab: 'sfx', label: 'Mute / unmute others', hint: "Plays when silencing/unsilencing someone's voice or soundboard." },
  sfxTransmitEnabled: { tab: 'sfx', label: 'Transmission start / stop', hint: 'Plays when mic opens or closes.' },
  sfxChatEnabled: { tab: 'sfx', label: 'Chat messages', hint: 'Plays on incoming chat messages, and a whisper in the conversation you have open.' },
  sfxMentionEnabled: { tab: 'sfx', label: 'Mentions & whispers', hint: 'Plays when someone names you or whispers you.', keywords: ['mention', 'ping', 'whisper', 'dm', 'direct message', 'chat', '@'] },
  sfxDeafenEnabled: { tab: 'sfx', label: 'Deafen / undeafen', hint: 'Plays when toggling deafen.' },
  sfxModerationEnabled: { tab: 'sfx', label: 'Moderation & Space events', hint: 'Plays on kicks, bans, locks, ownership transfers, or unlocking chat with an invite code.' },
  sfxSpotlightEnabled: { tab: 'sfx', label: 'Stage spotlight', hint: 'Plays when someone claims or loses the camera stage spotlight.' },
  sfxWatchEnabled: { tab: 'sfx', label: 'Watch / Stop watching', hint: "Plays when you start or stop watching someone's camera or screen." },
  sfxScreenShareEnabled: { tab: 'sfx', label: 'Screen sharing', hint: 'Plays when a screen share starts or stops.' },
  sfxCameraEnabled: { tab: 'sfx', label: 'Your camera', hint: 'Plays when you turn your camera on or off.' },
  sfxPeerCameraEnabled: { tab: 'sfx', label: "Others' cameras", hint: 'Plays when someone in your room turns their camera on or off.' },
  sfxTransferEnabled: { tab: 'sfx', label: 'File transfers', hint: 'Plays when someone offers you a file, or a transfer finishes or fails.' },
  sfxSharedFolderEnabled: { tab: 'sfx', label: 'Shared folder downloads', hint: 'Plays when someone starts downloading from your shared folder.' },
  sfxConnectionEnabled: { tab: 'sfx', label: 'Connection health', hint: "Plays when a peer's connection degrades, fails, or recovers." },

  soundboardEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Enable Soundboard', hint: 'Hear and play soundboard clips, and enable background sync.', keywords: ['soundboard', 'sounds', 'clips', 'enable', 'disable'] },
  soundboardButtonEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Show Soundboard button', hint: 'Show the Soundboard button in the title bar.', keywords: ['soundboard', 'button', 'toggle', 'panel', 'show', 'hide', 'title bar'] },
  soundboardVolume: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Soundboard volume', hint: 'Playback volume for triggered clips.', keywords: ['soundboard volume', 'clip volume', 'sounds'] },
  soundboardPresetsEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Preset sounds', hint: 'Show the bundled preset clips.', keywords: ['soundboard', 'presets', 'default sounds', 'custom only'] },
  soundboardCustomEnabled: { tab: 'soundboard', section: 'section-soundboard-general', label: 'Custom sounds', hint: 'Play and share custom sound clips. Turning off restricts playback to presets.', keywords: ['soundboard', 'custom', 'enable', 'disable', 'sync'] },
  soundboardShowPeerSounds: { tab: 'soundboard', section: 'section-soundboard-general', label: "Other users' sounds", hint: 'Show clips shared by other users in the panel. Sounds remain audible.', keywords: ['peer', 'others', 'hide', 'show', 'soundboard', 'clips', 'panel', 'other users'] },
  soundboardIconsEnabled: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Tile icons', hint: 'Show an icon on every soundboard tile.', keywords: ['icon', 'icons', 'symbol', 'glyph', 'picture', 'tile', 'grid', 'launchpad', 'label'] },
  soundboardLabelsEnabled: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Tile labels', hint: 'Show the sound name on every soundboard tile.', keywords: ['label', 'labels', 'name', 'text', 'soundboard', 'tile', 'hide', 'show'] },
  soundboardColorSource: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Tile colors', hint: 'Set tile color per clip, or per position.', options: { clip: 'Per clip', position: 'Per position' }, keywords: ['color', 'colour', 'tile', 'position', 'slot', 'pad', 'launchpad', 'board', 'per sound', 'soundboard'], keys: ['soundboardPositionColors'] },
  soundboardKeybindDisplay: { tab: 'soundboard', section: 'section-soundboard-appearance', label: 'Show trigger keys', hint: 'Show keybinds on tiles in place of the icon or name.', options: { off: 'Off', icon: 'Icon', label: 'Label' }, keywords: ['keybind', 'key', 'keys', 'hotkey', 'shortcut', 'trigger', 'binding', 'soundboard', 'tile', 'show'] },
  soundboardShowPeerIcons: { tab: 'soundboard', section: 'section-soundboard-appearance', label: "Other users' tile icons", hint: 'Show icons on clips shared by other users.', keywords: ['peer', 'others', 'icon', 'icons', 'glyph', 'symbol', 'tile', 'button', 'soundboard', 'hide', 'show', 'other users'] },
  soundboardShowPeerLabels: { tab: 'soundboard', section: 'section-soundboard-appearance', label: "Other users' tile labels", hint: 'Show sound names on clips shared by other users.', keywords: ['peer', 'others', 'label', 'labels', 'name', 'text', 'tile', 'button', 'soundboard', 'hide', 'show', 'other users'] },
  soundboardShowPeerColors: { tab: 'soundboard', section: 'section-soundboard-appearance', label: "Other users' tile colors", hint: 'Show colors chosen by other users on their clips.', keywords: ['peer', 'others', 'color', 'colour', 'tile', 'button', 'soundboard', 'hide', 'show', 'other users'] },
  soundStorage: { tab: 'soundboard', section: 'section-soundboard-storage', label: 'Sound storage', keywords: ['storage', 'disk', 'space', 'cache', 'clear', 'size', 'cleanup', 'delete', 'synced', 'bloat', 'mb'] },
  soundExport: { tab: 'soundboard', section: 'section-soundboard-storage', label: 'Export sounds', hint: 'Save clips as MP3s, one folder per group. Synced sounds come from people online in this Space.', keywords: ['export', 'backup', 'save', 'download', 'mp3', 'folder', 'copy', 'synced', 'sounds', 'clips'] },

  chatEnabled: { tab: 'chat', section: 'section-chat-settings', label: 'Enable Chat', hint: 'Space chat, room chat and Whispers. Off hides the chat panel, ignores incoming messages, and nobody can whisper you.', keywords: ['chat', 'enable', 'disable', 'off', 'text', 'messages', 'panel', 'hide', 'opt out', 'whispers'] },
  spaceChatInCall: { tab: 'chat', section: 'section-chat-settings', label: 'Space chat sounds in a call', hint: "While you're in a room: mentions only, or every Space message. Space chat is never read aloud during a call.", options: { mentions: 'Mentions only', all: 'Every message' }, keywords: ['space chat', 'sound', 'cue', 'call', 'room', 'quiet', 'silent'] },
  whispersEnabled: { tab: 'chat', section: 'section-chat-whispers', label: 'Allow whispers', hint: 'Let Space members whisper you. Off hides the Whispers tab, and others see your whispers are off.', keywords: ['whisper', 'whispers', 'dm', 'direct message', 'private', 'pm', 'block', 'disable', 'enable'] },
  whisperPreviews: { tab: 'chat', section: 'section-chat-whispers', label: 'Show whisper previews', hint: 'Also show whispers in the Space or room chat you have open. Off keeps them in the Whispers tab only.', keywords: ['whisper', 'whispers', 'preview', 'inline', 'dm', 'direct message', 'private', 'streaming', 'privacy'] },
  chatFontSize: { tab: 'chat', section: 'section-chat-settings', label: 'Chat Font Size', hint: 'Text size for chat messages and the input field.', keywords: ['font', 'size', 'scale', 'text', 'chat', 'zoom'] },
  chatDensity: { tab: 'chat', section: 'section-chat-settings', label: 'Chat Density', hint: 'Dense puts messages closer together.', options: { comfortable: 'Comfortable', dense: 'Dense' }, keywords: ['density', 'compact', 'spacing', 'tight', 'line height', 'chat'] },
  chatShowAvatars: { tab: 'chat', section: 'section-chat-settings', label: 'Show avatars', hint: 'Show avatars beside message groups.', keywords: ['avatar', 'picture', 'compact', 'density', 'chat', 'grouping'] },
  chatSpellCheck: { tab: 'chat', section: 'section-chat-settings', label: 'Spell check', hint: 'Highlight misspelled words in the chat input using your system language dictionary.', keywords: ['spell', 'spelling', 'check', 'dictionary', 'language', 'typo', 'grammar', 'squiggles'] },
  chatImageDownload: { tab: 'chat', section: 'section-chat-images', label: 'Download images', hint: 'Images come straight from whoever posted them, so they have to still be online.', options: { auto: 'Automatically', manual: 'On click', off: 'Never' }, keywords: ['chat images', 'image', 'images', 'photo', 'picture', 'screenshot', 'download', 'auto', 'manual', 'bandwidth', 'data', 'attachment', 'paste', 'gif'] },
  imageStorage: { tab: 'chat', section: 'section-chat-images', label: 'Image storage', keywords: ['image', 'images', 'clear', 'delete', 'cache', 'storage', 'disk', 'space', 'purge', 'privacy'] },
  pronunciations: { tab: 'tts', section: 'section-pronunciations', label: 'Pronunciations', hint: 'Say a word your way, in plain letters. Used by Read aloud and Speak for me.', keywords: ['tts', 'text to speech', 'say as', 'respell', 'name', 'gamer tag', 'mispronounced', 'word', 'phonetic', 'speak'] },
  customEmojis: { tab: 'chat', section: 'section-chat-emojis', label: 'Favorite Emojis', hint: 'Up to 24 emojis pinned to the top of your emoji picker.', keywords: ['custom emojis', 'emoji', 'emojis', 'custom', 'add', 'remove', 'reactions', 'sticker'] },
  chatHistoryPersist: { tab: 'chat', section: 'section-chat-history', label: 'Keep chat history', hint: 'Save Space chat, room chat and whispers across room switches and restarts.', keywords: ['history', 'persist', 'save', 'scrollback', 'log', 'restart', 'remember', 'privacy'] },
  whisperHistoryPersist: { tab: 'chat', section: 'section-chat-history', label: 'Keep whispers', hint: 'Save whisper conversations with your chat history. Off erases the saved ones.', keywords: ['whisper history', 'whisper', 'whispers', 'dm', 'private', 'save', 'history', 'disk', 'privacy', 'persist'] },
  savedMessages: { tab: 'chat', section: 'section-chat-history', label: 'Saved messages', keywords: ['clear chat history', 'clear', 'delete', 'history', 'wipe', 'purge', 'privacy', 'log', 'storage', 'disk'] },
  chatTts: { tab: 'tts', section: 'section-tts-read', label: 'Read messages aloud', hint: 'Reads Room chat to you, and Space chat outside a call. Whispers are not read aloud.', options: { off: 'Off', mentions: 'Mentions only', all: 'Every message' }, keywords: ['tts', 'text to speech', 'read aloud', 'voice', 'speak', 'speech'] },
  chatTtsSpeakOwnMessages: { tab: 'tts', section: 'section-tts-read', label: 'Read my own messages', hint: 'Also reads messages you send.', keywords: ['tts', 'own', 'self', 'sent', 'my messages'] },
  chatTtsSpeakWhenFocused: { tab: 'tts', section: 'section-tts-read', label: 'Read while focused', hint: 'Otherwise only reads while unfocused.', keywords: ['tts', 'focus', 'focused', 'unfocused', 'background'] },
  chatTtsSpeakName: { tab: 'tts', section: 'section-tts-read', label: "Read sender's name", hint: 'Reads "[name] says" before messages.', keywords: ['speak sender name', 'tts', 'name', 'sender', 'speak', 'announce'] },
  ttsVolume: { tab: 'tts', section: 'section-tts-read', label: 'Speech volume', hint: 'Read aloud, arrival announcements, and your own Speak for me.', keywords: ['tts', 'speech volume', 'volume', 'read aloud', 'text to speech', 'speech', 'loud', 'quiet', 'announcements'] },
  chatTtsVoice: { tab: 'tts', section: 'section-tts-read', label: 'Voice you hear', hint: 'Their own choice, or one voice for everyone.', keywords: ['tts', 'text to speech', 'read aloud', 'voice', 'override', 'same voice', 'female', 'male', 'kitten', 'voice pack', 'test'] },
  ttsRate: { tab: 'tts', section: 'section-tts-read', label: 'Reading rate', hint: 'How fast messages are read to you.', keywords: ['tts', 'text to speech', 'read aloud', 'speed', 'pace', 'fast', 'slow', 'rate'] },
  voicePreference: { tab: 'tts', section: 'section-tts-read', label: 'Your read-aloud voice', hint: "How others' Read aloud says your messages.", keywords: ['tts', 'voice', 'text to speech', 'preference', 'female', 'male', 'default'] },

  reactionsEnabled: { tab: 'reactions', label: 'Enable reactions', hint: 'See floating emoji reactions from others and send your own.', keywords: ['reactions', 'react', 'emoji', 'floating', 'disable', 'hide'] },
  reactionsButtonEnabled: { tab: 'reactions', label: 'Show React button', hint: 'Show the React button in the control bar.', keywords: ['reactions', 'react', 'button', 'show', 'hide', 'control bar'] },
  sharedEmojis: { tab: 'reactions', label: 'Shared emoji list', hint: 'Use one list for chat favorites and quick reactions.', options: { off: 'Off', customEmojis: 'Favorites', quickReactions: 'Reactions' }, keywords: ['favourites', 'sync', 'share', 'link', 'quick reactions', 'emoji'] },
  quickReactions: { tab: 'reactions', label: 'Quick Reactions', hint: 'Up to 24 emojis shown in the quick reaction popover.', keywords: ['quick', 'reactions', 'favourites', 'favorites', 'emoji', 'popover', 'picker'] },

  incomingFiles: { tab: 'files', section: 'section-files-receiving', label: 'Who can send you files', options: { everyone: 'Everyone', trusted: 'Trusted File Senders', nobody: 'Nobody' }, keywords: ['who can send me files', 'file', 'files', 'transfer', 'receive', 'incoming', 'offer', 'block', 'decline', 'trusted', 'spam', 'privacy'] },
  autoAcceptEnabled: { tab: 'files', section: 'section-files-receiving', label: 'Auto-accept files from Trusted File Senders', hint: 'Their files skip the prompt and save straight to the folder below.', keywords: ['file', 'files', 'transfer', 'auto', 'accept', 'trust', 'download', 'sharing', 'send'] },
  downloadDirectory: { tab: 'files', section: 'section-files-receiving', label: 'Save received files to', hint: 'Location for received files and default folder for save dialogs.', keywords: ['download folder', 'download', 'downloads', 'folder', 'directory', 'save', 'location', 'path', 'where', 'files', 'transfer', 'auto accept'] },
  askWhereToSave: { tab: 'files', section: 'section-files-receiving', label: 'Always ask where to save', hint: "Downloads from someone's shared folder ask for a folder each time instead of saving to the one above.", keywords: ['ask', 'save', 'where', 'folder', 'location', 'download', 'dialog', 'shared folder', 'choose'] },
  autoAcceptUsers: { tab: 'files', section: 'section-files-receiving', label: 'Trusted File Senders', hint: 'Files from these people are accepted automatically while auto-accept is on.', keywords: ['file', 'transfer', 'trust', 'trusted', 'sender', 'users', 'allow', 'list', 'auto accept', 'remove'] },
  sharedFolderEnabled: { tab: 'files', section: 'section-files-shared', label: 'Share a folder', hint: 'People you allow can browse it and download from it, straight from this computer, while you are online. Nothing is uploaded anywhere else.', keywords: ['shared folder', 'share', 'shared', 'folder', 'browse', 'library', 'host', 'download', 'files', 'directory'] },
  sharedFolderPath: { tab: 'files', section: 'section-files-shared', label: 'Folder', keywords: ['shared folder', 'path', 'choose', 'preview', 'clear'] },
  sharedFolderIncludeHidden: { tab: 'files', section: 'section-files-shared', label: 'Include hidden files', hint: 'Files and folders whose names start with a dot, like .git or .env, are left out unless this is on.', keywords: ['hidden', 'dot', 'dotfiles', 'git', 'env', 'shared folder', 'include', 'skip'] },
  sharedFolderSpaces: { tab: 'files', section: 'section-files-shared', label: 'Who can browse it', hint: 'Set for each Space. At most two people download at once.', keywords: ['shared folder access', 'who', 'access', 'permission', 'space', 'everyone', 'trusted', 'viewers', 'private', 'shared folder', 'browse', 'off'] },
  trustedFolderViewers: { tab: 'files', section: 'section-files-shared', label: 'Trusted Folder Viewers', hint: 'In Spaces set to Trusted Folder Viewers, only these people can browse your folder.', keywords: ['trusted', 'viewers', 'people', 'allow', 'list', 'friends', 'access', 'shared folder', 'remove'] },
  recentDownloads: { tab: 'files', section: 'section-files-shared', label: 'Recent downloads', keywords: ['activity', 'log', 'who downloaded', 'shared folder'] },
  uploadLimitMbps: { tab: 'files', section: 'section-files-limits', label: 'Upload speed limit', hint: 'One budget shared by everything you upload, downloads from your shared folder included.', keywords: ['upload', 'speed', 'limit', 'bandwidth', 'throttle', 'cap', 'mbps', 'file', 'transfer', 'send', 'call'] },
  downloadLimitMbps: { tab: 'files', section: 'section-files-limits', label: 'Download speed limit', hint: 'Files sent to you and downloads from shared folders arrive no faster than this. The sender does the slowing down.', keywords: ['download', 'speed', 'limit', 'bandwidth', 'throttle', 'cap', 'mbps', 'file', 'transfer', 'receive', 'shared folder', 'call', 'lag'] },
  transferLimitScope: { tab: 'files', section: 'section-files-limits', label: 'Apply the limits', hint: 'While in a room keeps transfers from crowding your call, and lets them run at full speed otherwise.', options: { room: 'While in a room', always: 'Always' }, keywords: ['speed limit', 'limit', 'in a room', 'call'] },

  doNotDisturb: { tab: 'notifications', label: 'Do Not Disturb', hint: 'Managed from your avatar menu or the Do Not Disturb key. Silences desktop notifications and incoming sounds while active. Mic cues and system alerts still play.', keywords: ['dnd', 'do not disturb', 'busy', 'silence', 'quiet', 'status'] },
  notifyMentions: { tab: 'notifications', section: 'section-notify-desktop', label: 'Mentions', hint: 'When someone names you in chat.', keywords: ['mention notifications', 'mention', 'mentions', 'ping', 'notification', 'desktop', 'toast', 'named', 'at', 'chat', 'alert'] },
  notifyWhispers: { tab: 'notifications', section: 'section-notify-desktop', label: 'Whispers', hint: 'When someone whispers you.', keywords: ['whisper notifications', 'whisper', 'whispers', 'private', 'direct', 'dm', 'message', 'notification', 'desktop', 'toast', 'chat', 'alert'] },
  notifyTransfers: { tab: 'notifications', section: 'section-notify-desktop', label: 'File transfers', hint: "An incoming offer, or a Trusted File Sender's transfer starting.", keywords: ['file transfer notifications', 'file', 'files', 'transfer', 'notification', 'desktop', 'toast', 'incoming', 'offer', 'download', 'alert'] },
  notifySharedFolder: { tab: 'notifications', section: 'section-notify-desktop', label: 'Shared folder downloads', hint: 'Someone starting a download from your shared folder.', keywords: ['shared folder notifications', 'shared folder', 'download', 'notification', 'desktop', 'toast', 'alert', 'files'] },
  presenceNotifyEnabled: { tab: 'notifications', section: 'section-notify-desktop', label: 'Someone arrives', hint: 'Notify when someone joins your room.', keywords: ['notify when unfocused', 'join', 'arrival', 'notification', 'desktop', 'toast', 'unfocused', 'background', 'game', 'presence', 'alert'] },
  notifyMutedTalk: { tab: 'notifications', section: 'section-notify-desktop', label: 'Talking while muted', hint: 'When you speak into a muted mic, with an Unmute button.', keywords: ['muted', 'mute', 'unmute', 'talking while muted', 'mic', 'notification', 'desktop', 'toast', 'alert'] },
  taskbarBadge: { tab: 'notifications', section: 'section-notify-desktop', label: 'Taskbar unread badge', hint: 'Unread count on the taskbar icon: every message, or only mentions and whispers.', options: { all: 'All messages', pings: 'Mentions & whispers', off: 'Off' }, keywords: ['taskbar badge', 'badge', 'taskbar', 'unread', 'notification', 'count', 'mentions only', 'pings', 'whispers'] },
  presencePulseEnabled: { tab: 'notifications', section: 'section-notify-arrivals', label: 'Highlight arrivals', hint: "Briefly highlights the new arrival's row and tile.", keywords: ['join', 'arrival', 'highlight', 'pulse', 'flash', 'presence', 'notice', 'visual'] },
  presenceTtsEnabled: { tab: 'notifications', section: 'section-notify-arrivals', label: 'Read arrivals aloud', hint: 'Announces arrivals in their own voice, at your speech volume.', keywords: ['join', 'arrival', 'tts', 'text to speech', 'read aloud', 'speak', 'announce', 'voice', 'presence'] },

  midiEnabled: { tab: 'keybindings', section: 'section-kb-midi', label: 'MIDI input', hint: 'Use a MIDI controller for keybinds across the app.', keywords: ['midi', 'launchpad', 'novation', 'controller', 'pad', 'note', 'trigger', 'enable', 'midi keybinds', 'learn', 'pedal'], keys: ['keybindMidiNotes'] },
  muteMode: { tab: 'keybindings', section: 'section-kb-voice', label: 'Mute mode', hint: 'Hold: muted while pressed. Toggle: press to mute/unmute.', options: HOLD_TOGGLE_LABELS, keywords: ['mute'] },
  deafenMode: { tab: 'keybindings', section: 'section-kb-voice', label: 'Deafen mode', hint: 'Hold: deafened while pressed. Toggle: press to deafen/undeafen.', options: HOLD_TOGGLE_LABELS, keywords: ['deafen'] },
  pttMode: { tab: 'keybindings', section: 'section-kb-voice', label: 'Push-to-talk mode', hint: 'Hold: live while pressed. Toggle: press to mute/unmute.', options: HOLD_TOGGLE_LABELS, keywords: ['ptt', 'push to talk'] },
  muteKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Mute key', keywords: ['mute', 'unmute', 'keybind', 'hotkey', 'key', 'bind'] },
  deafenKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Deafen key', keywords: ['deafen', 'keybind', 'hotkey', 'bind'] },
  pushToTalkKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Push-to-talk key', hint: 'System-wide hotkey. Pick an unused key.', keywords: ['ptt', 'push to talk', 'keybind', 'hotkey', 'key', 'bind'] },
  leaveRoomKey: { tab: 'keybindings', section: 'section-kb-voice', label: 'Leave Room Key', hint: 'System-wide hotkey to disconnect from the active room.', keywords: ['disconnect', 'leave', 'hang up', 'leave room', 'keybind', 'hotkey', 'bind'] },
  cameraKey: { tab: 'keybindings', section: 'section-kb-video', label: 'Camera Toggle Key', hint: 'System-wide hotkey to toggle camera.', keywords: ['camera key', 'camera', 'keybind', 'hotkey', 'video', 'bind'] },
  screenShareKey: { tab: 'keybindings', section: 'section-kb-video', label: 'Screen Share Toggle Key', hint: 'System-wide hotkey to toggle screen share.', keywords: ['screen share key', 'screen share', 'keybind', 'hotkey', 'bind'] },
  watchStageKey: { tab: 'keybindings', section: 'section-kb-video', label: 'Watch Stage Key', hint: 'System-wide hotkey to watch or stop watching the stream on stage.', keywords: ['watch', 'stop watching', 'stage', 'stream', 'keybind', 'hotkey', 'bind'] },
  chatPanelKey: { tab: 'keybindings', section: 'section-kb-chat', label: 'Chat Panel Key', hint: 'Toggle the chat panel visibility.', keywords: ['chat', 'keybind', 'hotkey', 'bind'] },
  ttsToggleKey: { tab: 'keybindings', section: 'section-kb-tts', label: 'Read aloud key', hint: 'Turns Read messages aloud on or off.', keywords: ['tts', 'keybind', 'hotkey', 'bind'] },
  speakForMeKey: { tab: 'keybindings', section: 'section-kb-tts', label: 'Speak for me key', hint: 'Turns Speak for me on or off.', keywords: ['speak for me', 'tts', 'text to speech', 'keybind', 'hotkey', 'bind'] },
  ttsStopKey: { tab: 'keybindings', section: 'section-kb-tts', label: 'Stop speech key', hint: 'Stops read-aloud and your own spoken messages.', keywords: ['tts', 'stop', 'keybind', 'hotkey', 'bind'] },
  compactModeKey: { tab: 'keybindings', section: 'section-kb-window', label: 'Compact Mode Key', hint: 'System-wide hotkey to toggle compact dock mode.', keywords: ['compact', 'dock', 'mini', 'window', 'keybind', 'hotkey', 'bind'] },
  dndKey: { tab: 'keybindings', section: 'section-kb-window', label: 'Do Not Disturb Key', hint: 'System-wide hotkey. Press for Do Not Disturb, again for Online.', keywords: ['dnd', 'do not disturb', 'busy', 'status', 'quiet', 'silence', 'keybind', 'hotkey', 'bind'] },
  soundboardPanelKey: { tab: 'keybindings', section: 'section-kb-soundboard', label: 'Soundboard Panel Key', hint: 'Toggle the soundboard panel visibility.', keywords: ['soundboard', 'panel', 'keybind', 'hotkey', 'bind'] },
  soundboardStopKey: { tab: 'keybindings', section: 'section-kb-soundboard', label: 'Stop All Sounds Key', hint: 'Stop every soundboard sound playing in the room, for everyone.', keywords: ['soundboard', 'stop', 'silence', 'panic', 'keybind', 'hotkey', 'bind'] },
  soundboardMuteKey: { tab: 'keybindings', section: 'section-kb-soundboard', label: 'Mute Soundboard Key', hint: 'Mute or unmute soundboard sounds on this device only.', keywords: ['soundboard', 'mute', 'unmute', 'silence', 'keybind', 'hotkey', 'bind'] },
  soundboardHotkeysGlobal: { tab: 'keybindings', section: 'section-kb-soundboard', label: 'Trigger while other apps are focused', hint: 'Allow soundboard hotkeys to trigger while other apps are focused.', keywords: ['global', 'background', 'trigger keys', 'soundboard'] },
  shortcutChatSearch: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Chat search', hint: 'Toggle search in the chat panel.', shortcut: 'Ctrl+F', keywords: ['find'] },
  shortcutClose: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Close or cancel', hint: 'Close an open modal, menu, or lightbox, or exit fill-screen.', shortcut: 'Escape', keywords: ['esc'] },
  shortcutSendMessage: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Send chat message', hint: 'Send the typed message in chat.', shortcut: 'Enter' },
  shortcutNewLine: { tab: 'keybindings', section: 'section-kb-builtin', label: 'New line in chat', hint: 'Insert a line break without sending.', shortcut: 'Shift+Enter' },
  shortcutMention: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Chat picker', hint: 'Tab steps through the commands, names or emoji offered while typing; Enter picks.', shortcut: 'Tab / Enter', keywords: ['@', 'mention autocomplete', 'emoji', 'command'] },
  shortcutFocusChat: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Focus chat input', hint: 'Focus the chat composer and open chat panel.', shortcut: '/', keywords: ['slash'] },
  shortcutSettings: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Open or close Settings', hint: 'Open or close the settings modal.', shortcut: 'Ctrl+,' },
  shortcutFillScreen: { tab: 'keybindings', section: 'section-kb-builtin', label: 'Toggle fill-screen', hint: 'Toggle fill-screen when watching a stream.', shortcut: 'F / F11', keywords: ['fullscreen', 'full screen'] },

  theme: { tab: 'ui', section: 'section-ui-appearance', label: 'Theme', hint: 'Application color theme. System follows Windows.', options: { system: 'System', light: 'Day', dark: 'Night', void: 'Void' }, keywords: ['theme', 'color', 'light', 'dark', 'dark mode', 'light mode', 'blaze', 'orange', 'midnight', 'appearance', 'colours', 'oled', 'amoled', 'black', 'pure black'] },
  cornerStyle: { tab: 'ui', section: 'section-ui-appearance', label: 'Corner Style', hint: 'How rounded tiles, buttons and avatars are.', options: { square: 'Square', sharp: 'Sharp', default: 'Default', round: 'Round' }, keywords: ['corner', 'corners', 'radius', 'rounded', 'shape'] },
  uiFont: { tab: 'ui', section: 'section-ui-appearance', label: 'Font', hint: 'System uses Segoe UI, the Windows font.', options: { outfit: 'Outfit', system: 'System' }, keywords: ['font', 'typeface', 'text', 'segoe', 'readability', 'letters'] },
  useSpaceUiAccentColor: { tab: 'ui', section: 'section-ui-appearance', label: 'Use Space’s UI Accent Color', hint: "Use the active Space's accent in the main window. Settings keeps your personal color.", keywords: ["use space's ui accent color", 'space accent', 'accent', 'color', 'colour', 'space color', 'ui accent', 'theme'] },
  uiAccentColor: { tab: 'ui', section: 'section-ui-appearance', label: 'UI Accent Color', hint: 'Your personal accent color, always applied in Settings.', keywords: ['ui accent', 'accent', 'color', 'colour', 'orange', 'custom color', 'interface color', 'theme'] },
  uiScale: { tab: 'ui', section: 'section-ui-display', label: 'UI Scale', hint: 'Adjust overall application size.', keywords: ['scale', 'zoom', 'size', 'ui', 'interface', 'accessibility', 'dpi'] },
  motionPreference: { tab: 'ui', section: 'section-ui-display', label: 'Motion', hint: 'Reduced minimizes motion effects. System follows Windows animation settings.', options: { system: 'System', full: 'Full', reduced: 'Reduced' }, keywords: ['motion', 'reduced motion', 'animation', 'animations', 'accessibility', 'a11y', 'vestibular', 'float', 'reactions', 'effects', 'movement'] },
  timeFormat: { tab: 'ui', section: 'section-ui-display', label: 'Time format', hint: 'Clock for chat messages and shared folder downloads. System follows your Windows region.', options: { system: 'System', '12h': '12-hour', '24h': '24-hour' }, keywords: ['time', 'clock', '12 hour', '24 hour', 'am', 'pm', 'military', 'timestamp', 'chat', 'format'] },
  hideSpaceBanner: { tab: 'ui', section: 'section-ui-display', label: 'Hide space banner image', hint: 'Show a compact, text-only space header, and drop the banner thumbnails from the space switcher.', keywords: ['banner', 'space', 'header', 'image', 'photo', 'minimal', 'compact'] },
  sidebarSide: { tab: 'ui', section: 'section-ui-layout', label: 'Sidebar position', hint: 'Put the sidebar on the left or right. The stage, control bar and side panels mirror with it.', options: { left: 'Left', right: 'Right' }, keywords: ['sidebar', 'side', 'dock', 'position', 'layout', 'mirror'] },
  controlBarSide: { tab: 'ui', section: 'section-ui-layout', label: 'Control bar position', hint: 'Put the control bar along the bottom or the top of the window.', options: { bottom: 'Bottom', top: 'Top' }, keywords: ['control', 'bar', 'position', 'layout'] },
  showOwnTile: { tab: 'ui', section: 'section-ui-layout', label: 'Show my own tile', hint: 'Hidden only while someone else is shown.', keywords: ['self view', 'own tile', 'my tile', 'hide self', 'hide me', 'self', 'tile', 'grid', 'room'] },
  showNonVideoTiles: { tab: 'ui', section: 'section-ui-layout', label: 'Show people without video', hint: "When anyone has a camera on, hides everyone who doesn't. Their voice still plays.", keywords: ['non-video', 'no video', 'without camera', 'hide', 'video only', 'cameras only', 'tile', 'grid', 'room', 'participants'] },
  sidebarDensity: { tab: 'ui', section: 'section-ui-layout', label: 'Sidebar density', hint: 'Dense makes room and user rows shorter.', options: { comfortable: 'Comfortable', dense: 'Dense' }, keywords: ['density', 'compact', 'rows', 'spacing', 'room list', 'users', 'sidebar'] },
  alwaysShowSharedFolderButton: { tab: 'ui', section: 'section-ui-display', label: 'Always show shared folder buttons', hint: 'People sharing a folder with you keep a folder button on their row in Users. Off shows it only on hover.', keywords: ['shared folder', 'folder', 'button', 'users', 'sidebar', 'row', 'hover', 'always', 'show', 'browse', 'sharing'] },

  signalingServer: { tab: 'connection', section: 'section-connection-status', label: 'Signaling server', hint: 'Used for connection setup. Media and files stream directly between peers.', keywords: ['signaling', 'server', 'connection', 'status', 'connected', 'endpoint', 'host', 'offline', 'down', 'outage'] },
  spaceWhere: { tab: 'connection', section: 'section-connection-status', label: 'Where it lives', keywords: ['backup', 'fallback', 'failover', 'signaling', 'server', 'outage', 'down', 'offline', 'redundancy', 'alternate', 'secondary', 'cant connect', 'unreachable', 'use a different signaling server', 'change', 'switch', 'override', 'custom', 'url', 'broken', 'temporary', 'emergency', 'recover'] },
  weakLinkWarnings: { tab: 'connection', section: 'section-connection-status', label: 'Show weak connection warnings', hint: 'Marks a tile while ping or packet loss to that person runs high.', keywords: ['ping', 'latency', 'lag', 'packet loss', 'connection quality', 'weak link', 'warning'] },
  networkCheck: { tab: 'connection', section: 'section-connection-status', label: 'Network check', hint: 'Checks whether this network allows the direct connections calls and file transfers need.', keywords: ['network', 'nat', 'strict', 'firewall', 'direct', 'connection', 'cant connect', 'unreachable', 'test', 'check', 'udp', 'hotspot'] },
  hostSignaling: { tab: 'connection', section: 'section-connection-host', label: 'Hosted on this PC', hint: 'Spaces set to This PC in Space Settings. Friends can join while Chickadee is running here.', keywords: ['host', 'hosting', 'self host', 'local', 'server', 'lan', 'own server', 'signaling', 'backup', 'offline', 'firewall'] },
  hostPortMapping: { tab: 'connection', section: 'section-connection-host', label: 'Open a port on my router', hint: 'Lets friends outside your network join Spaces you host.', keywords: ['upnp', 'nat-pmp', 'port', 'forward', 'router', 'internet', 'reachable', 'host', 'hosting'] },
  hostAddress: { tab: 'connection', section: 'section-connection-host', label: 'Address friends use', hint: 'Optional · a name or fixed address that reaches this PC. Invite codes put it first.', keywords: ['address', 'dynamic dns', 'ddns', 'domain', 'hostname', 'public', 'ip', 'host', 'hosting', 'router'] },
  hostPort: { tab: 'connection', section: 'section-connection-host', label: 'Port', hint: 'Changing it breaks invite codes already sent.', keywords: ['port', 'host', 'hosting', 'server', 'forward', 'router', 'firewall'] },

  launchOnStartup: { tab: 'app', section: 'section-app-window', label: 'Launch on startup', hint: 'Start app when Windows boots.', keywords: ['startup', 'autostart', 'boot', 'launch', 'windows', 'login'] },
  startMinimized: { tab: 'app', section: 'section-app-window', label: 'Start minimized', hint: 'Opens minimized to the taskbar on launch without taking focus.', keywords: ['start', 'startup', 'launch', 'minimized', 'minimised', 'taskbar', 'background', 'hidden', 'boot', 'quiet'] },
  closeBehavior: { tab: 'app', section: 'section-app-window', label: 'When closing the window', hint: 'Minimize to tray keeps voice connected. While hosting, closing always does.', options: { quit: 'Quit app', tray: 'Minimize to tray' }, keywords: ['tray', 'close', 'minimize', 'background', 'quit', 'system tray'] },
  hostOnly: { tab: 'connection', section: 'section-connection-host', label: 'Host only', hint: 'Closing the window keeps only hosting running. Starts with Windows and keeps the PC awake.', keywords: ['host only', 'server', 'always on', 'headless', 'background', 'hosting', 'tray', 'no window', 'dedicated', 'sleep', 'awake'] },
  alwaysOnTop: { tab: 'app', section: 'section-app-window', label: 'Always on top', hint: 'Pin window above other apps.', keywords: ['always on top', 'pin', 'window', 'focus', 'float'] },
  hardwareAcceleration: { tab: 'app', section: 'section-app-window', label: 'Hardware acceleration', hint: 'Uses your graphics card for drawing and video. Turn off if you see flicker, black screen shares or game stutter; video then costs more CPU.', keywords: ['gpu', 'graphics', 'graphics card', 'acceleration', 'flicker', 'black screen', 'stutter', 'performance', 'restart', 'driver'] },
  rememberWindowBounds: { tab: 'app', section: 'section-app-window', label: 'Remember window size & position', hint: 'Reopen the app where you left it.', keywords: ['window', 'position', 'size', 'remember', 'restore', 'geometry', 'bounds', 'monitor', 'maximized', 'placement'] },
  backupSettings: { tab: 'app', section: 'section-app-backup', label: 'Back up settings', hint: 'Preferences, keybinds, profile and Spaces. Importing on another PC joins as a new person.', keywords: ['export settings', 'export', 'backup', 'back up', 'save', 'file', 'copy', 'transfer settings'] },
  moveIdentity: { tab: 'app', section: 'section-app-backup', label: 'Move to another PC', hint: 'Same, plus who you are, so you keep Space ownership. Anyone with this file can be you.', keywords: ['move', 'migrate', 'new pc', 'new computer', 'switch pc', 'reinstall', 'identity', 'account', 'ownership', 'transfer'] },
  importBackup: { tab: 'app', section: 'section-app-backup', label: 'Import', hint: 'Restores a settings backup, or a Move to another PC file.', keywords: ['import settings', 'import', 'restore', 'load', 'open', 'backup', 'move', 'new pc', 'identity'] },
  resetLayout: { tab: 'app', section: 'section-app-reset', label: 'Reset layout & sizes', hint: 'Recenter the window and restore the sidebar and panels to default sizes.', keywords: ['reset', 'layout', 'sizes', 'size', 'default', 'window', 'position', 'sidebar', 'panel', 'panels', 'center', 'recenter', 'offscreen', 'off-screen', 'lost', 'missing'] },
  peerVolumes: { tab: 'app', section: 'section-app-reset', label: 'Per-person volumes', keywords: ['reset volumes', 'volume', 'volumes', 'reset', 'per user', 'per person', 'silenced', 'muted', 'unmute', 'clear', 'forget', 'saved'], keys: ['peerScreenVolumes'] },
  resetSettings: { tab: 'app', section: 'section-app-reset', label: 'Reset Application Settings', hint: 'Restore settings to defaults. Profiles and Spaces are preserved.', keywords: ['reset settings', 'defaults', 'restore defaults', 'factory reset', 'reset all'] },
} satisfies Record<string, Omit<SettingsRowDef, 'id'>>);

type RowSettingKey = keyof typeof ROWS & keyof PersistedSettings;
/** The ROWS keys whose setting holds a V. */
export type RowKeyOf<V> = { [K in RowSettingKey]: PersistedSettings[K] extends V ? K : never }[RowSettingKey];
/** The ROWS keys that declare option labels. */
export type OptionsRowKey = { [K in RowSettingKey]: (typeof ROWS)[K] extends { options: object } ? K : never }[RowSettingKey];

type UnionOf<K> = K extends SettingKey ? PersistedSettings[K] : never;
type MismatchedOptions = {
  [K in keyof typeof ROWS]: (typeof ROWS)[K] extends { options: infer O } ? ([keyof O] extends [UnionOf<K>] ? ([UnionOf<K>] extends [keyof O] ? never : K) : K) : never;
}[keyof typeof ROWS];
// Fails the build, naming the row, when its labels are not exactly its union's members: a new union member needs its label here.
export type OptionLabelsExact<T extends never = MismatchedOptions> = T;

/**
 * Settings no row or section changes, so search deliberately cannot find them:
 * identity, view state, per-peer data, window geometry, and anything edited
 * outside Settings. Every other key must be changed by a declaration.
 */
export const UNSEARCHABLE_SETTINGS: readonly SettingKey[] = [
  'userId',
  'spaces',
  'activeSpaceId',
  'identitySeed',
  'hostTls',
  'movedFromSpaces',
  'chatVisible',
  // Set from the control bar's profile popover, not Settings; the Do Not Disturb row
  // only reads it to say what is being silenced right now.
  'status',
  'windowBounds',
  'windowMaximized',
  'windowLayouts',
  'stageWindowBounds',
  // Dragged, not Settings controls: the chat panel width is the divider, the
  // sidebar width and its mini rail its own drag handle.
  'chatPanelWidth',
  'sidebarWidthScale',
  'sidebarMini',
  // Remembered from the control bar's last use, never shown in Settings.
  'defaultVideoAction',
  'compactMode',
  'roomsSectionCollapsed',
  'soundboardPanelVisible',
  'soundboardPanelWidth',
  // Arranged by dragging panels, never from Settings.
  'panelLayout',
  // Collapsed per section from the panel's own headers, never from Settings.
  'soundboardHiddenSections',
  // Per-peer data, muted and unmuted from the panel header and the user menu.
  'soundboardMutedUsers',
  // Per-peer data, muted and unmuted from the user menu.
  'chatTtsMutedUsers',
  // Muted from the panel's bottom bar.
  'soundboardMuted',
  'soundboardCollapsedGroups',
  // Collapsed from the Pronunciations card's Ungrouped header.
  'pronunciationsUngroupedCollapsed',
  // Muted and named from the Whispers tab's thread list.
  'whisperThreadPrefs',
];

export interface SearchEntry {
  id: string;
  label: string;
  tab: TabId;
  sectionId?: string;
}

const ROW_LIST: [string, SettingsRowDef][] = Object.entries(ROWS);
const TAB_SECTIONS = Object.entries(SECTIONS) as [TabId, readonly SectionDef[]][];

const SEARCHABLE = [
  ...ROW_LIST.map(([id, row]) => ({ id, label: row.label, tab: row.tab, sectionId: row.section, hint: row.hint, options: row.options && Object.values(row.options), keywords: row.shortcut ? [...(row.keywords ?? []), row.shortcut] : row.keywords })),
  ...TAB_SECTIONS.flatMap(([tab, sections]) =>
    sections
      .filter((s) => s.keywords)
      .map((s) => ({ id: s.id, label: s.title, tab, sectionId: s.id, hint: undefined, options: undefined, keywords: s.keywords })),
  ),
].map(({ hint, keywords, options, ...entry }) => ({
  entry,
  label: entry.label.toLowerCase(),
  keywords: keywords?.map((k) => k.toLowerCase()) ?? [],
  hint: hint?.toLowerCase() ?? '',
  options: options?.map((o) => o.toLowerCase()) ?? [],
}));

/** At most six rows and sections, those whose label matches first, then keyword matches, then hint or option label matches. */
export function getSearchResults(query: string): SearchEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const rank = (s: (typeof SEARCHABLE)[number]): number =>
    s.label.includes(q) ? 0 : s.keywords.some((k) => k.includes(q)) ? 1 : s.hint.includes(q) || s.options.some((o) => o.includes(q)) ? 2 : 3;
  return SEARCHABLE.map((s) => ({ s, rank: rank(s) }))
    .filter(({ rank }) => rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 6)
    .map(({ s }) => s.entry);
}
