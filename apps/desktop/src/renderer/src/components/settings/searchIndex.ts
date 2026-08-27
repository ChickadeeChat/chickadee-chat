import { MAX_ACTIVE_SOUNDBOARD_CLIPS } from '@chickadee/shared';
import type { TabId, SearchEntry } from './types';

export const SETTINGS_SEARCH_INDEX: SearchEntry[] = [
  { label: 'Avatar', description: 'Set or change your profile picture', tab: 'profile', sectionId: 'section-avatar', keywords: ['photo', 'picture', 'image', 'crop', 'pfp'] },
  { label: 'Display Name', description: 'Change your name shown to others', tab: 'profile', sectionId: 'section-display-name', keywords: ['name', 'username', 'handle'] },
  { label: 'User Accent Color', description: 'Your avatar ring and speaking glow color', tab: 'profile', sectionId: 'section-accent', keywords: ['accent', 'color', 'colour', 'theme', 'glow', 'ring', 'user accent'] },
  { label: 'Custom Status', description: 'A short line shown under your name', tab: 'profile', sectionId: 'section-custom-status', keywords: ['status', 'away', 'afk', 'brb', 'mood', 'busy', 'message'] },
  { label: 'Recent Statuses', description: 'Remember statuses you have used before', tab: 'profile', sectionId: 'section-custom-status', keywords: ['recent', 'history', 'remember', 'forget', 'status', 'chips'] },
  { label: 'Tile Background', description: 'Subtle background pattern for your participant tile', tab: 'profile', sectionId: 'section-tile-pattern', keywords: ['tile', 'background', 'pattern', 'svg', 'texture', 'jigsaw', 'leaves', 'wallpaper', 'card'] },
  { label: 'Input Device', description: 'Select your active microphone', tab: 'audio', sectionId: 'section-devices', keywords: ['microphone', 'mic', 'input', 'device'] },
  { label: 'Output Device', description: 'Select your speakers or headphones', tab: 'audio', sectionId: 'section-devices', keywords: ['speaker', 'headphones', 'output', 'device', 'playback'] },
  { label: 'Mic Volume', description: 'Adjust mic level and boost', tab: 'audio', sectionId: 'section-devices', keywords: ['gain', 'volume', 'boost', 'mic level'] },
  { label: 'Input Mode', description: 'Voice activation or Push-to-Talk', tab: 'audio', sectionId: 'section-input-mode', keywords: ['ptt', 'push to talk', 'voice activation', 'vad', 'transmit', 'sensitivity', 'threshold'] },
  { label: 'Push-to-Talk Key', description: 'System-wide hotkey for push-to-talk', tab: 'keybindings', sectionId: 'section-kb-voice', keywords: ['ptt', 'push to talk', 'keybind', 'hotkey', 'key', 'bind'] },
  { label: 'Mute Key', description: 'System-wide hotkey to mute/unmute mic', tab: 'keybindings', sectionId: 'section-kb-voice', keywords: ['mute', 'unmute', 'keybind', 'hotkey', 'key', 'bind'] },
  { label: 'Noise Suppression', description: 'Removes steady background noise while speaking', tab: 'audio', sectionId: 'section-processing', keywords: ['noise', 'background', 'suppress', 'filter', 'processing'] },
  { label: 'Echo Cancellation', description: 'Prevents mic from picking up speaker audio', tab: 'audio', sectionId: 'section-processing', keywords: ['echo', 'feedback', 'cancellation', 'processing'] },
  { label: 'Auto Gain Control', description: 'Automatically adjusts mic volume to a consistent level', tab: 'audio', sectionId: 'section-processing', keywords: ['agc', 'auto gain', 'automatic', 'level', 'processing'] },
  { label: 'Video Quality', description: 'Caps outbound bitrate for camera and screen share', tab: 'video', sectionId: 'section-video-quality', keywords: ['quality', 'bitrate', 'bandwidth', 'data saver', 'cpu', 'performance', 'video', 'streaming'] },
  { label: 'Upload Limit', description: 'Cap total upload of your spotlighted stage stream', tab: 'video', sectionId: 'section-video-quality', keywords: ['upload', 'bandwidth', 'budget', 'limit', 'mbps', 'bitrate', 'stage', 'spotlight', 'uplink', 'internet speed'] },

  { label: 'Camera Resolution', description: 'Set streaming resolution for your camera', tab: 'video', sectionId: 'section-camera', keywords: ['camera', 'resolution', '720p', '1080p', '4k', 'quality', 'fps', 'framerate'] },
  { label: 'Screen Share Quality', description: 'Maximum resolution and framerate for screen sharing', tab: 'video', sectionId: 'section-screen-share', keywords: ['screen share', 'screen capture', 'resolution', 'framerate', 'fps', 'quality'] },

  { label: 'Sound Effects', description: 'Enable or disable all audio cues', tab: 'sfx', keywords: ['sfx', 'sounds', 'audio cues', 'join', 'leave', 'beep', 'chime', 'notification'] },
  { label: 'SFX Volume', description: 'Sound effects volume', tab: 'sfx', keywords: ['sfx volume', 'sound effects volume', 'sounds'] },
  { label: 'Join & Leave Sounds', description: 'Separate cues for someone arriving in or leaving your room', tab: 'sfx', keywords: ['join', 'leave', 'arrive', 'arrival', 'entered', 'left', 'chime', 'sound', 'presence', 'someone joined'] },
  { label: 'Highlight Arrivals', description: "Briefly highlights a new arrival's row and tile", tab: 'sfx', sectionId: 'section-presence', keywords: ['join', 'arrival', 'highlight', 'pulse', 'flash', 'presence', 'notice', 'visual'] },
  { label: 'Read Arrivals Aloud', description: 'Speaks "Alice joined the room" in their own voice', tab: 'sfx', sectionId: 'section-presence', keywords: ['join', 'arrival', 'tts', 'text to speech', 'read aloud', 'speak', 'announce', 'voice', 'presence'] },
  { label: 'Notify When Unfocused', description: 'Desktop notification when someone joins while you are in another app', tab: 'sfx', sectionId: 'section-presence', keywords: ['join', 'arrival', 'notification', 'desktop', 'toast', 'unfocused', 'background', 'game', 'presence', 'alert'] },
  { label: 'Enable Soundboard', description: 'Hear and play soundboard clips, and turn background sync on or off', tab: 'soundboard', keywords: ['soundboard', 'sounds', 'clips', 'enable', 'disable'] },
  { label: 'Show Soundboard Toggle', description: 'Show or hide the Soundboard button in the title bar', tab: 'soundboard', keywords: ['soundboard', 'button', 'toggle', 'panel', 'show', 'hide', 'title bar'] },
  { label: 'Soundboard Volume', description: 'Playback volume for triggered clips', tab: 'soundboard', keywords: ['soundboard volume', 'clip volume', 'sounds'] },
  { label: 'Preset Sounds', description: 'Show or hide the bundled preset clips', tab: 'soundboard', keywords: ['soundboard', 'presets', 'default sounds', 'custom only'] },
  { label: 'Enable Custom Sounds', description: 'Play and share your own custom soundboard clips', tab: 'soundboard', keywords: ['soundboard', 'custom', 'enable', 'disable', 'sync'] },
  { label: 'Sound Icons', description: 'Show or hide icons on soundboard tiles', tab: 'soundboard', keywords: ['icon', 'icons', 'symbol', 'glyph', 'picture', 'tile', 'grid', 'launchpad', 'label'] },
  { label: 'Sound Labels', description: 'Show or hide the sound name on each soundboard tile', tab: 'soundboard', keywords: ['label', 'labels', 'name', 'text', 'soundboard', 'tile', 'hide', 'show'] },
  { label: 'Show Trigger Keys', description: "Show a clip's trigger key on its tile instead of the icon or the name", tab: 'soundboard', keywords: ['keybind', 'key', 'keys', 'hotkey', 'shortcut', 'trigger', 'binding', 'soundboard', 'tile', 'show', 'icon', 'label'] },
  { label: 'Custom Sounds', description: 'Add or remove your own soundboard clips', tab: 'soundboard', keywords: ['soundboard', 'custom', 'add sound', 'clips'] },
  { label: 'Sounds Manager', description: 'Organize your soundboard clips into categories', tab: 'soundboard', keywords: ['soundboard', 'categories', 'organize', 'manager', 'groups'] },
  { label: 'Share a Category', description: `Share a soundboard category with the room (up to ${MAX_ACTIVE_SOUNDBOARD_CLIPS} active clips)`, tab: 'soundboard', keywords: ['soundboard', 'share', 'active', 'category', 'unshare'] },
  { label: 'Sound Storage', description: 'Disk used by your clips and those synced from others, and clearing the synced ones', tab: 'soundboard', keywords: ['storage', 'disk', 'space', 'cache', 'clear', 'size', 'cleanup', 'delete', 'synced', 'bloat', 'mb'] },
  { label: 'Text-to-Speech', description: 'Speaks new chat messages aloud', tab: 'chat', sectionId: 'section-chat-tts', keywords: ['tts', 'text to speech', 'read aloud', 'voice', 'speak', 'speech'] },
  { label: 'Speak Own Messages', description: 'Also reads your own sent messages', tab: 'chat', sectionId: 'section-chat-tts', keywords: ['tts', 'own', 'self', 'sent', 'my messages'] },
  { label: 'Speak While Focused', description: 'Reads messages even while the app is focused', tab: 'chat', sectionId: 'section-chat-tts', keywords: ['tts', 'focus', 'focused', 'unfocused', 'background'] },
  { label: 'Speak Sender Name', description: 'Reads the sender\'s name before messages', tab: 'chat', sectionId: 'section-chat-tts', keywords: ['tts', 'name', 'sender', 'speak', 'announce'] },
  { label: 'Chat Voice', description: 'Your voice for others using TTS', tab: 'chat', sectionId: 'section-chat-tts', keywords: ['tts', 'voice', 'text to speech', 'preference', 'uk', 'female', 'male'] },
  { label: 'Enable Chat', description: 'Take part in room text chat at all', tab: 'chat', sectionId: 'section-chat-settings', keywords: ['chat', 'enable', 'disable', 'off', 'text', 'messages', 'panel', 'hide', 'opt out'] },
  { label: 'Chat Font Size', description: 'Chat message text size', tab: 'chat', sectionId: 'section-chat-settings', keywords: ['font', 'size', 'scale', 'text', 'chat', 'zoom'] },
  { label: 'Chat Width', description: 'Room chat panel width', tab: 'chat', sectionId: 'section-chat-settings', keywords: ['width', 'panel', 'chat', 'size', 'scale'] },
  { label: 'Show Avatars', description: 'Show a small avatar beside each group of chat messages', tab: 'chat', sectionId: 'section-chat-settings', keywords: ['avatar', 'picture', 'compact', 'density', 'chat', 'grouping'] },
  { label: 'Keep Chat History', description: 'Keep messages between room switches and restarts', tab: 'chat', sectionId: 'section-chat-history', keywords: ['history', 'persist', 'save', 'scrollback', 'log', 'restart', 'remember', 'privacy'] },
  { label: 'Clear Chat History', description: 'Delete every saved room log from this device', tab: 'chat', sectionId: 'section-chat-history', keywords: ['clear', 'delete', 'history', 'wipe', 'purge', 'privacy', 'log', 'storage', 'disk'] },
  { label: 'Enable Reactions', description: 'See floating emoji reactions from others and send your own', tab: 'reactions', keywords: ['reactions', 'react', 'emoji', 'floating', 'disable', 'hide'] },
  { label: 'Show React Button', description: 'Show or hide the React button in the control bar', tab: 'reactions', keywords: ['reactions', 'react', 'button', 'show', 'hide', 'control bar'] },
  { label: 'Theme', description: 'Application color theme', tab: 'ui', keywords: ['theme', 'color', 'light', 'dark', 'blaze', 'orange', 'midnight', 'appearance', 'colours'] },
  { label: 'UI Accent Color', description: 'Custom accent color for the interface', tab: 'ui', sectionId: 'section-ui-accent', keywords: ['ui accent', 'accent', 'color', 'colour', 'orange', 'custom color', 'interface color', 'theme'] },
  { label: "Use Space's UI Accent Color", description: 'Follow the active Space custom UI accent color', tab: 'ui', sectionId: 'section-ui-accent', keywords: ['space accent', 'accent', 'color', 'colour', 'space color', 'ui accent', 'theme'] },
  { label: 'Motion', description: 'Reduce animated movement, or follow the system setting', tab: 'ui', keywords: ['motion', 'reduced motion', 'animation', 'animations', 'accessibility', 'a11y', 'vestibular', 'float', 'reactions', 'effects', 'movement'] },
  { label: 'Chat Panel Position', description: 'Dock the chat panel left or right of the room', tab: 'ui', keywords: ['chat', 'panel', 'position', 'left', 'right', 'layout', 'side', 'dock'] },
  { label: 'Soundboard Panel Position', description: 'Dock the soundboard panel left or right of the room', tab: 'ui', keywords: ['soundboard', 'sounds', 'panel', 'position', 'left', 'right', 'layout', 'side', 'dock'] },
  { label: 'Swap Chat and Soundboard Panels', description: 'Order the two panels when both are docked on the same side', tab: 'ui', keywords: ['swap', 'order', 'chat', 'soundboard', 'panel', 'side', 'layout', 'reorder'] },
  { label: 'Hide Space Banner', description: 'Show a compact, text-only header instead of the banner photo', tab: 'ui', keywords: ['banner', 'space', 'header', 'image', 'photo', 'minimal', 'compact'] },
  { label: 'Tile Backgrounds', description: 'Show custom background patterns on participant tiles', tab: 'ui', keywords: ['tile', 'background', 'pattern', 'svg', 'disable', 'hide', 'card', 'patterns'] },
  { label: 'Monochrome Tile Backgrounds', description: 'Use a neutral color for background patterns instead of accent colors', tab: 'ui', keywords: ['tile', 'background', 'monochrome', 'mono', 'neutral', 'gray', 'grey', 'white', 'color', 'accent'] },
  { label: 'UI Scale', description: 'Adjust overall application size', tab: 'ui', keywords: ['scale', 'zoom', 'size', 'ui', 'interface', 'accessibility', 'dpi'] },
  { label: 'Launch on Startup', description: 'Start app when Windows boots', tab: 'app', keywords: ['startup', 'autostart', 'boot', 'launch', 'windows', 'login'] },
  { label: 'Minimize to Tray', description: 'Minimize to tray keeps voice connected', tab: 'app', keywords: ['tray', 'close', 'minimize', 'background', 'quit', 'system tray'] },
  { label: 'Always on Top', description: 'Pin window above other apps', tab: 'app', keywords: ['always on top', 'pin', 'window', 'focus', 'float'] },
  { label: 'Remember Window Size & Position', description: 'Reopen the app where you left it', tab: 'app', keywords: ['window', 'position', 'size', 'remember', 'restore', 'geometry', 'bounds', 'monitor', 'maximized', 'placement'] },
  { label: 'Reset Window Position', description: 'Recenter the window at the default size', tab: 'app', keywords: ['reset', 'window', 'position', 'center', 'recenter', 'offscreen', 'off-screen', 'lost', 'missing'] },
  { label: 'Taskbar Badge', description: 'Show unread count on taskbar icon', tab: 'app', keywords: ['badge', 'taskbar', 'unread', 'notification', 'count'] },
  { label: 'Auto-Accept Files', description: 'Accept file transfers from trusted users without a prompt', tab: 'app', keywords: ['file', 'files', 'transfer', 'auto', 'accept', 'trust', 'download', 'sharing', 'send'] },
  { label: 'Trusted Users', description: 'Users whose file transfers save straight to Downloads', tab: 'app', keywords: ['file', 'transfer', 'trust', 'trusted', 'allow', 'list', 'auto accept', 'remove'] },
  { label: 'Voice Quality', description: 'Caps outbound bitrate for your voice', tab: 'audio', sectionId: 'section-voice-quality', keywords: ['audio quality', 'voice quality', 'bitrate', 'bandwidth', 'mono', 'stereo'] },
  { label: 'Deafen Key', description: 'System-wide hotkey to deafen/undeafen', tab: 'keybindings', sectionId: 'section-kb-voice', keywords: ['deafen', 'keybind', 'hotkey', 'bind'] },
  { label: 'Camera Key', description: 'System-wide hotkey to toggle camera', tab: 'keybindings', sectionId: 'section-kb-video', keywords: ['camera', 'keybind', 'hotkey', 'video', 'bind'] },
  { label: 'Screen Share Key', description: 'System-wide hotkey to toggle screen share', tab: 'keybindings', sectionId: 'section-kb-video', keywords: ['screen share', 'keybind', 'hotkey', 'bind'] },
  { label: 'Chat Panel Key', description: 'System-wide hotkey to toggle chat', tab: 'keybindings', sectionId: 'section-kb-chat', keywords: ['chat', 'keybind', 'hotkey', 'bind'] },
  { label: 'TTS Toggle Key', description: 'System-wide hotkey to toggle TTS', tab: 'keybindings', sectionId: 'section-kb-chat', keywords: ['tts', 'keybind', 'hotkey', 'bind'] },
  { label: 'TTS Stop Key', description: 'System-wide hotkey to stop current TTS', tab: 'keybindings', sectionId: 'section-kb-chat', keywords: ['tts', 'stop', 'keybind', 'hotkey', 'bind'] },
  { label: 'Soundboard Panel Key', description: 'System-wide hotkey to toggle soundboard', tab: 'keybindings', sectionId: 'section-kb-soundboard', keywords: ['soundboard', 'panel', 'keybind', 'hotkey', 'bind'] },
  { label: 'Soundboard Trigger Keys', description: 'Bind keys to soundboard positions (each plays the Nth active clip)', tab: 'keybindings', sectionId: 'section-kb-soundboard', keywords: ['soundboard', 'sound', 'clip', 'position', 'slot', 'keybind', 'hotkey', 'bind', 'trigger', 'f1', 'launchpad'] },
  { label: 'MIDI Input', description: 'Trigger soundboard clips from a MIDI controller or launchpad', tab: 'keybindings', sectionId: 'section-kb-soundboard', keywords: ['midi', 'launchpad', 'novation', 'controller', 'pad', 'note', 'soundboard', 'trigger'] },
  { label: 'Signaling Server', description: 'Which signaling server you are currently connected through', tab: 'connection', sectionId: 'section-connection-status', keywords: ['signaling', 'server', 'connection', 'status', 'connected', 'endpoint', 'host', 'offline', 'down', 'outage'] },
  { label: 'Backup Signaling Servers', description: 'Extra signaling servers tried automatically when the usual one is down', tab: 'connection', sectionId: 'section-connection-status', keywords: ['backup', 'fallback', 'failover', 'signaling', 'server', 'outage', 'down', 'offline', 'redundancy', 'alternate', 'secondary', 'cant connect', 'unreachable'] },
  { label: 'Host a Signaling Server', description: 'Run a signaling server on this PC as a backup for your group', tab: 'connection', sectionId: 'section-connection-host', keywords: ['host', 'hosting', 'self host', 'local', 'server', 'lan', 'own server', 'signaling', 'backup', 'offline', 'port', 'firewall'] },
  { label: 'Use a Different Signaling Server', description: 'Point this Space at another signaling server - the way to recover while the usual one is down', tab: 'connection', sectionId: 'section-connection-override', keywords: ['server', 'signaling', 'change', 'switch', 'override', 'custom', 'url', 'down', 'outage', 'offline', 'broken', 'cant connect', 'unreachable', 'temporary', 'emergency', 'recover'] },
];

export const SUBSECTIONS: Partial<Record<string, { label: string; id: string }[]>> = {
  profile: [
    { label: 'Avatar', id: 'section-avatar' },
    { label: 'Display Name', id: 'section-display-name' },
    { label: 'User Accent Color', id: 'section-accent' },
    { label: 'Custom Status', id: 'section-custom-status' },
    { label: 'Tile Background', id: 'section-tile-pattern' },
  ],
  audio: [
    { label: 'Devices', id: 'section-devices' },
    { label: 'Input Mode', id: 'section-input-mode' },
    { label: 'Processing', id: 'section-processing' },
    { label: 'Voice Quality', id: 'section-voice-quality' },
  ],
  video: [
    { label: 'Video Quality', id: 'section-video-quality' },
    { label: 'Camera', id: 'section-camera' },
    { label: 'Screen Share', id: 'section-screen-share' },

  ],
  sfx: [{ label: 'Join & Leave', id: 'section-presence' }],
  chat: [
    { label: 'Chat', id: 'section-chat-settings' },
    { label: 'Emojis', id: 'section-chat-emojis' },
    { label: 'History', id: 'section-chat-history' },
    { label: 'Text-to-Speech', id: 'section-chat-tts' },
    { label: 'Keybindings', id: 'section-chat-keybindings' },
  ],
  keybindings: [
    { label: 'Voice & Audio', id: 'section-kb-voice' },
    { label: 'Video', id: 'section-kb-video' },
    { label: 'Chat', id: 'section-kb-chat' },
    { label: 'Soundboard', id: 'section-kb-soundboard' },
  ],
  soundboard: [
    { label: 'Keybindings', id: 'section-soundboard-keybindings' },
  ],
  ui: [
    { label: 'UI Accent Color', id: 'section-ui-accent' },
  ],
  connection: [
    { label: 'Status', id: 'section-connection-status' },
    { label: 'Use a Different Signaling Server', id: 'section-connection-override' },
    { label: 'Host a Signaling Server', id: 'section-connection-host' },
  ],
};

export const TAB_LABELS: Record<TabId, string> = {
  profile: 'My Profile', audio: 'Voice & Audio', video: 'Video',
  sfx: 'Sound Effects', chat: 'Chat', reactions: 'Reactions', ui: 'User Interface',
  app: 'App Settings', keybindings: 'Keybindings', soundboard: 'Soundboard',
  connection: 'Connection',
};

export function getSearchResults(query: string): SearchEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return SETTINGS_SEARCH_INDEX.filter(({ label, description, keywords }) =>
    label.toLowerCase().includes(q) ||
    (description ?? '').toLowerCase().includes(q) ||
    keywords.some((k) => k.toLowerCase().includes(q))
  ).slice(0, 6);
}
