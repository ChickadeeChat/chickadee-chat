import type { BannedUser, Room } from './protocol';
import type { CustomStatus, PresenceStatus } from './sanitize';
import type { EndpointPreference } from './signalingEndpoints';

export interface SpaceInfo {
  id: string;
  name: string;
  rooms: Room[];
  customSignalingUrl?: string;
  joinSecret?: string;
  /**
   * Per-space secret proving this client owns its `userId` here. Must be
   * persisted and never regenerated: losing it means the server refuses this
   * userId until a full signaling restart clears the binding.
   * undefined = not yet minted (a Space last joined by a pre-update client).
   */
  identityToken?: string;
  /** null/undefined = unclaimed: a pre-ownership Space, or one whose server-side record was lost across a restart. */
  ownerId?: string | null;
  /** WebP/JPEG, authored for the sidebar's widest resizable state. */
  bannerDataUrl?: string | null;
  /** Custom UI accent color for the Space (#rrggbb). null/undefined = default (blaze orange). */
  uiAccentColor?: string | null;
  /**
   * Mirrored by EVERY member so that after a server restart wipes the in-memory
   * list, the (possibly newly transferred) owner can re-seed it.
   * undefined = never seen a ban-state (treat as []).
   */
  bannedUsers?: BannedUser[];
  /** Mirrored and re-seeded like `bannedUsers`. undefined = never seen (false). */
  locked?: boolean;
  /**
   * Mirrored and re-seeded like `bannedUsers`, plus a reason of its own: this
   * list cannot be delivered through the server it exists to replace, so it has
   * to already be on disk. undefined = never seen ([]).
   */
  fallbackSignalingUrls?: string[];
}

export type ThemeName = 'light' | 'dark';

/** `system` follows the OS `prefers-reduced-motion`; the other two override it in either direction. */
export type MotionPreference = 'system' | 'full' | 'reduced';

/**
 * Which soundboard tile element the clip's trigger key replaces. A
 * SUBSTITUTION, not an extra element — the tile keeps its geometry either way —
 * so it applies only to a tile whose replaced element is actually shown and
 * which has a key bound to its current position.
 */
export type SoundboardKeybindDisplay = 'off' | 'icon' | 'label';

/** x/y may be negative — a monitor arranged left of or above the primary has negative coordinates. */
export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Stored per display arrangement, so a laptop that moves between desks gets the right placement at each. */
export interface WindowLayout {
  bounds: WindowRect;
  maximized: boolean;
}

/** `'max'` drops the per-stream video cap; the upload budget still bounds the stage. Lower tiers trade quality for mesh bandwidth/CPU. */
export type VideoQuality = 'max' | 'high' | 'balanced' | 'saver';
/** Mic tiers. Screen-share audio is not a user tier — it has one fixed stereo profile. */
export type AudioQuality = 'high' | 'balanced' | 'saver';

export interface PersistedSettings {
  /** Generated once in main if missing. */
  userId: string;
  displayName: string;
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  /**
   * Per-Space memory of the endpoint that last produced a `welcome`, so
   * relaunching mid-outage doesn't replay the walk from a primary already known
   * to be down. Deliberately NOT written back into
   * `SpaceInfo.customSignalingUrl`: App's connection effect depends on that
   * field and `signaling.join` is not idempotent, so mutating it on failover
   * would rebuild the whole WebRTC mesh every time the endpoint changed. An
   * ordering hint, never a configuration change — and time-bounded, so a group
   * drifts back to the primary once it recovers.
   */
  lastGoodSignalingUrl: Record<string, EndpointPreference>;
  chatVisible: boolean;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  /** Listener-side auto-level: compressor + makeup gain on incoming peer audio. */
  normalizeVoices: boolean;
  /** 0–2, keyed by stable userId so manual boosts survive reconnects. */
  peerVolumes: Record<string, number>;
  /** 0–2, independent of `peerVolumes` (voice). Keyed by stable userId. */
  peerScreenVolumes: Record<string, number>;
  inputMode: 'voice' | 'ptt';
  /** RMS gate level (0..1) for voice-activation mode. */
  vadThreshold: number;
  /** Hangover (ms) the voice-activation gate stays open after the level drops. */
  vadReleaseMs: number;
  /** '' = system default. */
  inputDeviceId: string;
  /** setSinkId target; '' = system default. */
  outputDeviceId: string;
  pushToTalkKey: string;
  /** 'hold' = mic live while key held; 'toggle' = press to unmute/mute. */
  pttMode: 'hold' | 'toggle';
  sfxEnabled: boolean;
  sfxVolume: number;
  /**
   * The cue for someone ARRIVING. Keeps its historic name (it used to cover both
   * directions) so an existing "off" preference survives the split.
   */
  sfxJoinLeaveEnabled: boolean;
  /** The cue for someone LEAVING. Absent = inherit `sfxJoinLeaveEnabled`. */
  sfxLeaveEnabled: boolean;
  sfxMuteEnabled: boolean;
  sfxMuteOtherEnabled: boolean;
  sfxTransmitEnabled: boolean;
  sfxChatEnabled: boolean;
  sfxDeafenEnabled: boolean;
  sfxModerationEnabled: boolean;
  sfxSpotlightEnabled: boolean;
  sfxScreenShareEnabled: boolean;
  sfxTransferEnabled: boolean;
  sfxConnectionEnabled: boolean;
  badgeNotificationsEnabled: boolean;
  /** Reads a join/leave aloud in the arriving peer's own synced voice. Off by default — it's chatty. */
  presenceTtsEnabled: boolean;
  /** Briefly highlight an arriving user's sidebar row + participant tile. */
  presencePulseEnabled: boolean;
  /** The only channel besides audio that reaches a fullscreen game. Off by default. */
  presenceNotifyEnabled: boolean;
  status: PresenceStatus;
  /**
   * '' = none. Flat rather than nested so the renderer's getter/setter factory
   * stays mechanical and the value reaches the sidebar's memo comparators as a
   * primitive.
   */
  customStatusEmoji: string;
  /** '' = none; at most MAX_CUSTOM_STATUS_LEN graphemes. */
  customStatusText: string;
  /**
   * Epoch ms, or null for never. CLIENT-ONLY and deliberately never on the wire:
   * only the setting client can act on it, so peers are spared a field they'd
   * have to keep in sync and the server stays stateless about it.
   */
  customStatusExpiresAt: number | null;
  /** Most recent first. */
  recentCustomStatuses: CustomStatus[];
  /** Off clears `recentCustomStatuses` in the same write — a stale list surviving is what turning this off asks to prevent. */
  rememberRecentStatuses: boolean;
  micVolume: number;
  /** 0–1, applied to all peer audio. */
  outputVolume: number;
  muteKey: string;
  muteMode: 'hold' | 'toggle';

  cameraResolution: string;
  cameraFramerate: string;
  screenResolution: string;
  screenFramerate: string;
  videoQuality: VideoQuality;
  audioQuality: AudioQuality;
  /**
   * Mbps across ALL viewers combined — per-viewer bitrate is budget/viewers, so
   * the mesh stays safe as a room fills. 0 = unlimited (tier cap only).
   */
  uploadBudgetMbps: number;
  uiScale: number;
  /** Packaged builds only. */
  launchOnStartup: boolean;
  closeBehavior: 'quit' | 'tray';
  alwaysOnTop: boolean;
  /** Off also clears `windowBounds`/`windowMaximized`, so re-enabling starts from the current window, not a stale rect. */
  rememberWindowBounds: boolean;
  /**
   * Last NORMAL (un-maximized) rect, or null for the default size. `width` is
   * recorded only in full view (the dock's width derives from
   * `sidebarWidthScale`) while x/y/height are shared by both modes. Always
   * clamped onto a live display before use: the window is frameless, so an
   * off-screen restore would leave no title bar to drag it back with.
   *
   * This pair is the MOST RECENT placement from any arrangement — what a first
   * visit to an unseen display setup falls back to (see `windowLayouts`).
   */
  windowBounds: WindowRect | null;
  /** Only meaningful outside compact mode, which can't maximize. */
  windowMaximized: boolean;
  /**
   * Placement per display ARRANGEMENT, keyed by a fingerprint of all connected
   * displays, so a docked laptop and a standalone one stop overwriting each
   * other. An unseen arrangement falls back to `windowBounds`/`windowMaximized`
   * clamped onto whatever is present, which beats jumping to the centered
   * default just because a monitor was added.
   */
  windowLayouts: Record<string, WindowLayout>;
  theme: ThemeName;
  motionPreference: MotionPreference;
  /**
   * Off removes this client from room text chat entirely — no toggle, no panel,
   * and inbound messages are dropped before they reach the log, the badges,
   * notifications or read-aloud. Reactions ride the same wire message but are a
   * separate feature and keep working.
   */
  chatEnabled: boolean;
  /** Chat message text size in PIXELS, not a scale. One of CHAT_FONT_SIZES. */
  chatFontSize: number;
  chatPosition: 'left' | 'right';
  /** PIXELS, not a scale: the panel is a fixed-width column the room flexes around. Clamped to PANEL_MIN_WIDTH..PANEL_MAX_WIDTH on read. */
  chatPanelWidth: number;
  chatShowAvatars: boolean;
  /** Off also erases what is already stored. */
  chatHistoryPersist: boolean;
  /** Relative to normal (1.0–2.0). */
  sidebarWidthScale: number;
  /** Web Speech API. */
  chatTtsEnabled: boolean;
  chatTtsSpeakName: boolean;
  chatTtsSpeakOwnMessages: boolean;
  chatTtsSpeakWhenFocused: boolean;
  /** TTS voice-category id peers use to read this user's chat aloud; '' = system default. */
  voicePreference: string;
  /** base64 data URL (128×128 WebP/JPEG). */
  avatarDataUrl: string | null;
  /** '#rrggbb', or '' to fall back to the auto-assigned color. */
  accentColor: string;
  /** Custom UI accent color ('#rrggbb') or '' for default (Blaze Orange). */
  uiAccentColor: string;
  /** Remembered custom '#rrggbb' picks, shared by every color picker in the app. */
  customColors: string[];
  /** When true, follows the active Space's UI accent color if set. Default true. */
  useSpaceUiAccentColor: boolean;
  defaultVideoAction: 'camera' | 'screen';
  deafenKey: string;
  deafenMode: 'hold' | 'toggle';
  cameraKey: string;
  screenShareKey: string;
  chatPanelKey: string;
  soundboardPanelKey: string;
  ttsToggleKey: string;
  ttsStopKey: string;
  /** Sidebar-only dock: the window shrinks and the room header/grid/control-bar are hidden. */
  compactMode: boolean;
  roomsSectionCollapsed: boolean;
  hideSpaceBanner: boolean;
  customEmojis: string[];
  quickReactions: string[];
  /** When true, quick reactions sync directly with customEmojis (Chat Favorites). */
  reactionsUseFavorites: boolean;
  /** ANDed with `reactionsButtonEnabled` for the React button — off hides it, on alone isn't sufficient. */
  reactionsEnabled: boolean;
  /** Lets a user hide their own reaction UI while still seeing floating reactions others trigger. */
  reactionsButtonEnabled: boolean;
  /** Master switch for the file-transfer trust list (pause without clearing it). */
  autoAcceptEnabled: boolean;
  /**
   * Keyed by stable userId; `displayName` is a snapshot from when trust was
   * granted, so the Settings list renders offline users too.
   */
  autoAcceptUsers: { userId: string; displayName: string }[];
  /** Master switch: background manifest sync, playback and the ingest pipeline all gate on this. */
  soundboardEnabled: boolean;
  /** 0–2. Separate from `sfxVolume` — these are full-fidelity user clips, not UI chimes. */
  soundboardVolume: number;
  /**
   * ANDed with `soundboardEnabled`, so it can never open a panel for a disabled
   * feature. Turning it off also CLOSES an open panel, which would otherwise be
   * stranded with nothing left to dismiss it.
   */
  soundboardButtonEnabled: boolean;
  soundboardPanelVisible: boolean;
  /** PIXELS — see `chatPanelWidth`. */
  soundboardPanelWidth: number;
  soundboardPosition: 'left' | 'right';
  /**
   * Order of the two side panels WITHIN a side. Only visible when both dock on
   * the same side — with one each side there is nothing to reorder, which is why
   * the two position settings alone can't express it.
   */
  swapSidePanels: boolean;
  soundboardPresetsEnabled: boolean;
  /**
   * Custom clips specifically. Off does NOT delete clips already added — it
   * stops them syncing out and stops new ones being added. Presets unaffected.
   */
  soundboardCustomEnabled: boolean;
  /** Presentational and local only — hides other users' shared clips in the soundboard panel without disabling playback or background sync. */
  soundboardShowPeerSounds: boolean;
  /**
   * Section ids collapsed in the soundboard panel: 'presets', 'own', or a
   * peer's stable userId (never their session id, which is minted per socket).
   * Display only — a collapsed clip still plays and still syncs.
   */
  soundboardHiddenSections: string[];
  /** Presentational and local only — drops the tile color a peer picked for their clip; your own clips keep theirs. */
  soundboardShowPeerColors: boolean;
  /** Presentational and local only — hides the glyph on a peer's tiles; your own tiles keep theirs. */
  soundboardShowPeerIcons: boolean;
  /** Presentational and local only — hides the clip name on a peer's tiles; your own tiles keep theirs. */
  soundboardShowPeerLabels: boolean;
  /** Presentational and local only — never stops icons being stored, picked or advertised. */
  soundboardIconsEnabled: boolean;
  /** Presentational and local only. */
  soundboardLabelsEnabled: boolean;
  soundboardKeybindDisplay: SoundboardKeybindDisplay;
  /** Index-aligned accelerators for the trigger POSITIONS; '' is unbound. Readers must guard with Array.isArray. */
  soundboardHotkeys: string[];
  /** Index-aligned MIDI note numbers for the same positions; null is unbound. */
  soundboardMidiNotes: (number | null)[];
  /** Off restricts position hotkeys to the before-input path (Chickadee focused only). */
  soundboardHotkeysGlobal: boolean;
  soundboardMidiEnabled: boolean;
}

export const DEFAULT_ROOMS: Room[] = [
  { id: 'general', label: 'General', icon: 'chat-bubble', type: 'hybrid' },
  { id: 'gaming', label: 'Gaming', icon: 'dice-twenty-faces-twenty', type: 'hybrid' },
  { id: 'lounge', label: 'Lounge', icon: 'sofa', type: 'hybrid' },
];

/**
 * The chat font-size slider's detents, px. Absolute sizes rather than a
 * percentage, so the number on the slider is the number on screen. 14 is the
 * default; 13 stays a detent because it was what the old 1.0 scale rendered,
 * and the migration lands existing users back on it. The rest of the panel is
 * sized as ratios of this one value (CSS derives `--chat-font-scale` from it).
 */
export const CHAT_FONT_SIZES: number[] = [12, 13, 14, 15, 16, 18, 20, 24];

export const DEFAULT_QUICK_REACTIONS: readonly string[] = [
  '🔥', '😂', '👍', '❤️', '🎉', '💀',
  '🚀', '👀', '👏', '💯', '🤣', '🤯',
  '😭', '😎', '🤔', '🫡', '✨', '🙌',
  '🥳', '🎮', '🐥', '⚡', '🤝', '💩',
];

export function defaultSettings(): PersistedSettings {
  return {
    userId: '',
    displayName: '',
    spaces: [],
    activeSpaceId: null,
    lastGoodSignalingUrl: {},
    chatVisible: false,
    noiseSuppression: true,
    echoCancellation: true,
    autoGainControl: true,
    normalizeVoices: true,
    peerVolumes: {},
    peerScreenVolumes: {},
    inputMode: 'voice',
    vadThreshold: 0.0316,
    vadReleaseMs: 1000,
    inputDeviceId: '',
    outputDeviceId: '',
    pushToTalkKey: '',
    pttMode: 'hold',
    sfxEnabled: true,
    sfxVolume: 0.25,
    sfxJoinLeaveEnabled: true,
    sfxLeaveEnabled: true,
    sfxMuteEnabled: true,
    sfxMuteOtherEnabled: true,
    sfxTransmitEnabled: false,
    sfxChatEnabled: true,
    sfxDeafenEnabled: true,
    sfxModerationEnabled: true,
    sfxSpotlightEnabled: true,
    sfxScreenShareEnabled: true,
    sfxTransferEnabled: true,
    sfxConnectionEnabled: true,
    badgeNotificationsEnabled: true,
    presenceTtsEnabled: false,
    presencePulseEnabled: true,
    presenceNotifyEnabled: false,
    status: 'online',
    customStatusEmoji: '',
    customStatusText: '',
    customStatusExpiresAt: null,
    recentCustomStatuses: [],
    rememberRecentStatuses: true,
    micVolume: 1.0,
    outputVolume: 1.0,
    muteKey: '',
    muteMode: 'toggle',

    cameraResolution: '720p',
    cameraFramerate: '30',
    screenResolution: '1080p',
    screenFramerate: '30',
    videoQuality: 'high',
    audioQuality: 'high',
    uploadBudgetMbps: 20,
    uiScale: 1.0,
    launchOnStartup: false,
    closeBehavior: 'quit',
    alwaysOnTop: false,
    rememberWindowBounds: true,
    windowBounds: null,
    windowMaximized: false,
    windowLayouts: {},
    theme: 'dark',
    motionPreference: 'system',
    chatEnabled: true,
    chatFontSize: 14,
    chatPosition: 'right',
    chatPanelWidth: 280,
    chatShowAvatars: true,
    chatHistoryPersist: true,
    sidebarWidthScale: 1.0,
    chatTtsEnabled: false,
    chatTtsSpeakName: true,
    chatTtsSpeakOwnMessages: true,
    chatTtsSpeakWhenFocused: true,
    voicePreference: '',
    avatarDataUrl: null,
    accentColor: '',
    uiAccentColor: '',
    customColors: [],
    useSpaceUiAccentColor: true,
    defaultVideoAction: 'screen',
    deafenKey: '',
    deafenMode: 'toggle',
    cameraKey: '',
    screenShareKey: '',
    chatPanelKey: '',
    soundboardPanelKey: '',
    ttsToggleKey: '',
    ttsStopKey: '',
    compactMode: false,
    roomsSectionCollapsed: false,
    hideSpaceBanner: false,
    customEmojis: [],
    quickReactions: [...DEFAULT_QUICK_REACTIONS],
    reactionsUseFavorites: false,
    reactionsEnabled: true,
    reactionsButtonEnabled: true,
    autoAcceptEnabled: true,
    autoAcceptUsers: [],
    soundboardEnabled: true,
    soundboardVolume: 0.5,
    soundboardButtonEnabled: true,
    soundboardPanelVisible: false,
    soundboardPanelWidth: 280,
    soundboardPosition: 'right',
    swapSidePanels: false,
    soundboardPresetsEnabled: true,
    soundboardCustomEnabled: true,
    soundboardShowPeerSounds: true,
    soundboardHiddenSections: [],
    soundboardShowPeerColors: true,
    soundboardShowPeerIcons: true,
    soundboardShowPeerLabels: true,
    soundboardIconsEnabled: true,
    soundboardLabelsEnabled: true,
    soundboardKeybindDisplay: 'off',
    soundboardHotkeys: [],
    soundboardMidiNotes: [],
    soundboardHotkeysGlobal: true,
    soundboardMidiEnabled: false,
  };
}

/**
 * Carry forward preferences whose key was later split or renamed.
 *
 * Must run against the RAW parsed file, before `defaultSettings()` is merged in
 * — that merge fills every key, after which "never set" and "set to the default"
 * are indistinguishable. This is the only layer that can honour an old
 * preference; a renderer-side `??` fallback on the merged snapshot compiles,
 * reads plausibly, and silently never fires.
 */
export function migrateLegacySettings(
  stored: Record<string, unknown>,
  merged: PersistedSettings,
): PersistedSettings {
  const next = { ...merged };

  // Someone who had the combined cue off must not have the departure cue handed
  // back to them by the split.
  if (!('sfxLeaveEnabled' in stored) && typeof stored.sfxJoinLeaveEnabled === 'boolean') {
    next.sfxLeaveEnabled = stored.sfxJoinLeaveEnabled;
  }

  // The panels were sized by a 1.0-2.0 scale of a 280px base before they became
  // fixed-width columns. Carry a chosen width across the representation change
  // rather than snapping the panel back to the default.
  if (!('chatPanelWidth' in stored) && typeof stored.chatWidthScale === 'number') {
    next.chatPanelWidth = Math.round(280 * stored.chatWidthScale);
  }
  if (!('soundboardPanelWidth' in stored) && typeof stored.soundboardWidthScale === 'number') {
    next.soundboardPanelWidth = Math.round(280 * stored.soundboardWidthScale);
  }

  // The 'max' voice tier is gone: measured, it sent 32 kbps mono (libwebrtc's
  // default) against 48 kbps for 'high', i.e. the top tier was the worst one and
  // its "stereo" never existed. This is a VALUE migration, not a key-presence one
  // like the three above — the key is still written, it just can't hold 'max'.
  if (stored.audioQuality === 'max') next.audioQuality = 'high';

  // Chat text was a 0.5-2.0 scale of a 13px base before the slider started
  // naming absolute pixel sizes. Carry the chosen size onto the nearest detent.
  if (!('chatFontSize' in stored) && typeof stored.chatFontScale === 'number') {
    const px = 13 * stored.chatFontScale;
    next.chatFontSize = CHAT_FONT_SIZES.reduce((a, b) =>
      Math.abs(b - px) < Math.abs(a - px) ? b : a,
    );
  }

  return next;
}

/**
 * Whether "Reset to defaults" touches a key. `preserve` is for things a reset
 * must not destroy — identity, the user's Spaces, and content they authored —
 * as opposed to preferences, which is what a reset is for.
 *
 * Typed as a TOTAL map: a new key with no entry here is a compile error. The
 * hand-written reset this replaced silently skipped five preferences, and
 * nothing could have caught that, because a missing line looks like every other
 * missing line.
 */
export type SettingResetPolicy = 'reset' | 'preserve';

export const SETTING_RESET_POLICY: Record<keyof PersistedSettings, SettingResetPolicy> = {
  // Identity. Regenerating userId would forfeit ownership and re-open bans.
  userId: 'preserve',
  displayName: 'preserve',
  avatarDataUrl: 'preserve',
  accentColor: 'preserve',
  // The user's Spaces and how to reach them. Wiping these is unrecoverable —
  // an invite code can't be re-derived from nothing.
  spaces: 'preserve',
  activeSpaceId: 'preserve',
  lastGoodSignalingUrl: 'preserve',
  // Authored content and per-person data, not preferences.
  customStatusEmoji: 'preserve',
  customStatusText: 'preserve',
  customStatusExpiresAt: 'preserve',
  customColors: 'preserve',
  recentCustomStatuses: 'preserve',
  customEmojis: 'preserve',
  peerVolumes: 'preserve',
  peerScreenVolumes: 'preserve',
  autoAcceptUsers: 'preserve',
  // Window geometry has its own dedicated "Reset window position" control, so
  // it stays out of the blanket reset rather than being reset from two places.
  windowBounds: 'preserve',
  windowMaximized: 'preserve',
  windowLayouts: 'preserve',

  chatVisible: 'reset',
  noiseSuppression: 'reset',
  echoCancellation: 'reset',
  autoGainControl: 'reset',
  normalizeVoices: 'reset',
  inputMode: 'reset',
  vadThreshold: 'reset',
  vadReleaseMs: 'reset',
  inputDeviceId: 'reset',
  outputDeviceId: 'reset',
  pushToTalkKey: 'reset',
  pttMode: 'reset',
  sfxEnabled: 'reset',
  sfxVolume: 'reset',
  sfxJoinLeaveEnabled: 'reset',
  sfxLeaveEnabled: 'reset',
  sfxMuteEnabled: 'reset',
  sfxMuteOtherEnabled: 'reset',
  sfxTransmitEnabled: 'reset',
  sfxChatEnabled: 'reset',
  sfxDeafenEnabled: 'reset',
  sfxModerationEnabled: 'reset',
  sfxSpotlightEnabled: 'reset',
  sfxScreenShareEnabled: 'reset',
  sfxTransferEnabled: 'reset',
  sfxConnectionEnabled: 'reset',
  badgeNotificationsEnabled: 'reset',
  presenceTtsEnabled: 'reset',
  presencePulseEnabled: 'reset',
  presenceNotifyEnabled: 'reset',
  status: 'reset',
  rememberRecentStatuses: 'reset',
  micVolume: 'reset',
  outputVolume: 'reset',
  muteKey: 'reset',
  muteMode: 'reset',
  cameraResolution: 'reset',
  cameraFramerate: 'reset',
  screenResolution: 'reset',
  screenFramerate: 'reset',
  videoQuality: 'reset',
  audioQuality: 'reset',
  uploadBudgetMbps: 'reset',
  uiScale: 'reset',
  launchOnStartup: 'reset',
  closeBehavior: 'reset',
  alwaysOnTop: 'reset',
  rememberWindowBounds: 'reset',
  theme: 'reset',
  motionPreference: 'reset',
  chatEnabled: 'reset',
  chatFontSize: 'reset',
  chatPosition: 'reset',
  chatPanelWidth: 'reset',
  chatShowAvatars: 'reset',
  chatHistoryPersist: 'reset',
  sidebarWidthScale: 'reset',
  chatTtsEnabled: 'reset',
  chatTtsSpeakName: 'reset',
  chatTtsSpeakOwnMessages: 'reset',
  chatTtsSpeakWhenFocused: 'reset',
  voicePreference: 'reset',
  uiAccentColor: 'reset',
  useSpaceUiAccentColor: 'reset',
  defaultVideoAction: 'reset',
  deafenKey: 'reset',
  deafenMode: 'reset',
  cameraKey: 'reset',
  screenShareKey: 'reset',
  chatPanelKey: 'reset',
  soundboardPanelKey: 'reset',
  ttsToggleKey: 'reset',
  ttsStopKey: 'reset',
  compactMode: 'reset',
  roomsSectionCollapsed: 'reset',
  hideSpaceBanner: 'reset',
  quickReactions: 'reset',
  reactionsUseFavorites: 'reset',
  reactionsEnabled: 'reset',
  reactionsButtonEnabled: 'reset',
  autoAcceptEnabled: 'reset',
  soundboardEnabled: 'reset',
  soundboardVolume: 'reset',
  soundboardButtonEnabled: 'reset',
  soundboardPanelVisible: 'reset',
  soundboardPanelWidth: 'reset',
  soundboardPosition: 'reset',
  swapSidePanels: 'reset',
  soundboardPresetsEnabled: 'reset',
  soundboardCustomEnabled: 'reset',
  soundboardShowPeerSounds: 'reset',
  soundboardHiddenSections: 'reset',
  soundboardShowPeerColors: 'reset',
  soundboardShowPeerIcons: 'reset',
  soundboardShowPeerLabels: 'reset',
  soundboardIconsEnabled: 'reset',
  soundboardLabelsEnabled: 'reset',
  soundboardKeybindDisplay: 'reset',
  soundboardHotkeys: 'reset',
  soundboardMidiNotes: 'reset',
  soundboardHotkeysGlobal: 'reset',
  soundboardMidiEnabled: 'reset',
};

/** The patch a "Reset to defaults" applies: every `reset` key at its default. */
export function resetSettingsPatch(): Partial<PersistedSettings> {
  const defaults = defaultSettings();
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(defaults) as (keyof PersistedSettings)[]) {
    if (SETTING_RESET_POLICY[key] === 'reset') patch[key] = defaults[key];
  }
  return patch as Partial<PersistedSettings>;
}
