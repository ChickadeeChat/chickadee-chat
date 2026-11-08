import type { BannedUser, Room } from './protocol';
import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  MAX_ROOMS,
  clampString,
  isSpaceKey,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizeBanList,
  sanitizePersonList,
  sanitizePronunciations,
  sanitizeBannerDataUrl,
  sanitizeIdentityToken,
  sanitizeRoomPolicy,
  sanitizeSignalingEndpoints,
  sanitizeSpaceOrRoomId,
  sanitizeUiAccentColor,
  type PresenceStatus,
  type PronunciationItem,
} from './sanitize';
import { signalingUrlError } from './signalingEndpoints';
import {
  DEFAULT_PANEL_LAYOUT,
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH_PER_TEXT_PX,
  SIDEBAR_MAX_SCALE,
  sanitizePanelLayout,
  type PanelColumn,
} from './shellGeometry';
import type { SharedFolderAudience } from './sharedFolder';

/** The Space fields only its owner may change. */
export type SpaceOwnerField = 'name' | 'bannerDataUrl' | 'uiAccentColor';

/**
 * A room as the Space record holds it: what its box opened to, beside the box.
 * `box` undefined = our own label and icon, not sealed yet; `sealed` = a box
 * from the server not opened yet, so the label and icon are a placeholder or stale.
 */
export type SpaceRoom = Omit<Room, 'box'> & { label: string; icon: string; box?: string; sealed?: true };

export interface SpaceInfo {
  id: string;
  name: string;
  rooms: SpaceRoom[];
  /**
   * Each owner field sealed, as it rides the wire (null = no banner or accent).
   * undefined = our own value, not sealed yet. Kept so a join can seed it at once.
   */
  boxes?: Partial<Record<SpaceOwnerField, string | null>>;
  /** Owner fields whose box came from the server and has not opened yet: their values are stale or a placeholder. */
  sealed?: SpaceOwnerField[];
  customSignalingUrl?: string;
  joinSecret?: string;
  /**
   * Seals this Space's chat lines and rides the invite code (`<id>#<key>`). Unlike
   * `joinSecret` it never reaches a server, and an export keeps it so a restored
   * Space still decrypts. undefined = not yet held: the owner's first Copy Code mints it.
   */
  spaceKey?: string;
  /**
   * Per-space secret proving this client owns its `userId` here. Must be
   * persisted and never regenerated: losing it means the server refuses this
   * userId until a full signaling restart clears the binding.
   * undefined = not yet minted; `ensureSpaceIdentityToken` mints one on join.
   */
  identityToken?: string;
  /**
   * Owner fields edited while this Space was not the live one, so they never
   * reached the server; the values are in their own fields. The next fresh-join
   * `welcome` pushes them and clears this, or drops them and takes the
   * server's values, if the server no longer says we own the Space. Persisted
   * because editing a Space you are not in and then quitting is the ordinary
   * sequence; in memory the edit would revert on the next launch.
   */
  pending?: SpaceOwnerField[];
  /** null/undefined = unclaimed: nobody has claimed it, or its server-side record was lost across a restart. */
  ownerId?: string | null;
  /** WebP/JPEG, authored for the sidebar's widest resizable state. */
  bannerDataUrl?: string | null;
  /** Custom UI accent color for the Space (#rrggbb). null/undefined = default (Deep Amber). */
  uiAccentColor?: string | null;
  /**
   * Mirrored by EVERY member so that after a server restart wipes the in-memory
   * list, the (possibly newly transferred) owner can re-seed it.
   * undefined = never seen a ban-state (treat as []).
   */
  bannedUsers?: BannedUser[];
  /** Mirrored and re-seeded like `bannedUsers`. undefined = never seen (false). */
  locked?: boolean;
  /** The owner's shared-folder switch, mirrored and re-seeded like `locked`. */
  sharedFoldersOff?: boolean;
  /** The owner's Space chat switch, mirrored and re-seeded like `locked`. */
  spaceChatOff?: boolean;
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

/** `system` follows the locale's clock. */
export type TimeFormat = 'system' | '12h' | '24h';
/** The read-aloud voice others hear you in; '' = each listener's default voice. */
export type VoicePreference = '' | 'female' | 'male';
/** The voice others hear when speak-for-me voices our typed lines: our blends of Kitten's, built by scripts/g2p-lab/pack.mjs, or the user's own (`customVoiceA`). */
export type KittenVoice = 'Rose' | 'Lilly' | 'Julian' | 'Milo' | 'Custom';
/** Kitten's own voices: the pack's style tables, which every voice blends. */
export type KittenStockVoice = 'Bella' | 'Luna' | 'Rosie' | 'Kiki' | 'Jasper' | 'Bruno' | 'Hugo' | 'Leo';
export type SfxSet = 'aurora' | 'arcade' | 'kalimba';

export type IncomingFilesPolicy = 'everyone' | 'trusted' | 'nobody';
export type TransferLimitScope = 'room' | 'always';

/**
 * Which soundboard tile element the clip's trigger key replaces. A
 * SUBSTITUTION, not an extra element; the tile keeps its geometry either way,
 * so it applies only to a tile whose replaced element is actually shown and
 * which has a key bound to its current position.
 */
export type SoundboardKeybindDisplay = 'off' | 'icon' | 'label';

/**
 * Where a soundboard tile takes its colour from. A MODE, not an override: in
 * 'position' an uncoloured position advertises no colour at all rather than falling
 * back to the clip's own, so a launchpad user gets the pad layout they set and
 * nothing else. The clip colours stay stored underneath either way.
 */
export type SoundboardColorSource = 'clip' | 'position';

/** x/y may be negative: a monitor arranged left of or above the primary has negative coordinates. */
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
/** Mic tiers. Screen-share audio is not a user tier: it has one fixed stereo profile. */
export type AudioQuality = 'high' | 'balanced' | 'saver';
/** Strong = RNNoise in the mic graph. */
export type NoiseSuppression = 'off' | 'standard' | 'strong';

export interface PersistedSettings {
  /** Generated once in main if missing. */
  userId: string;
  displayName: string;
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  /**
   * Space id -> the `identityToken` of a Space removed from this device. The
   * server keeps that binding after the Space leaves our list, so adding it back
   * has to present the same token: a fresh one is refused as `identity-conflict`
   * until the server restarts.
   */
  removedSpaceIdentityTokens: Record<string, string>;
  chatVisible: boolean;
  noiseSuppression: NoiseSuppression;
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
  /** '' = whatever Chromium picks. Mirrors `inputDeviceId`, incl. the stale-device fallback. */
  cameraDeviceId: string;
  pushToTalkKey: string;
  /** 'hold' = mic live while key held; 'toggle' = press to unmute/mute. */
  pttMode: 'hold' | 'toggle';
  /**
   * How long the mic stays open after a Push-to-Talk key is RELEASED, ms.
   * Releasing on the last syllable otherwise clips it. 0 disables the delay.
   * Voice activation's equivalent is `vadReleaseMs`.
   */
  pttReleaseMs: number;
  sfxEnabled: boolean;
  sfxVolume: number;
  sfxSet: SfxSet;
  /** The cue for someone ARRIVING. Keeps its historic name: it once covered both directions. */
  sfxJoinLeaveEnabled: boolean;
  /** The cue for someone LEAVING. */
  sfxLeaveEnabled: boolean;
  /** The cue for joining/switching a Space. */
  sfxSpaceJoinEnabled: boolean;
  /** The cue for leaving a Space. */
  sfxSpaceLeaveEnabled: boolean;
  sfxMuteEnabled: boolean;
  sfxMuteOtherEnabled: boolean;
  sfxTransmitEnabled: boolean;
  sfxChatEnabled: boolean;
  /** The `mention` slot: a mention, or a whisper you are not looking at. */
  sfxMentionEnabled: boolean;
  sfxDeafenEnabled: boolean;
  sfxModerationEnabled: boolean;
  sfxSpotlightEnabled: boolean;
  sfxScreenShareEnabled: boolean;
  sfxTransferEnabled: boolean;
  sfxSharedFolderEnabled: boolean;
  sfxWatchEnabled: boolean;
  sfxCameraEnabled: boolean;
  sfxPeerCameraEnabled: boolean;
  sfxConnectionEnabled: boolean;
  /** `pings` counts only mentions and whispers; `off` clears the badge. */
  taskbarBadge: 'all' | 'pings' | 'off';
  /** Reads a join/leave aloud in the arriving peer's own synced voice. Off by default: it's chatty. */
  presenceTtsEnabled: boolean;
  /** Briefly highlight an arriving user's sidebar row + participant tile. */
  presencePulseEnabled: boolean;
  /** The only channel besides audio that reaches a fullscreen game. Off by default. */
  presenceNotifyEnabled: boolean;
  /** Desktop toast when someone names you in chat while the window is unfocused. */
  notifyMentions: boolean;
  /** Desktop toast for a whisper while the window is unfocused. */
  notifyWhispers: boolean;
  /** Desktop toast for an incoming offer, or a trusted sender's transfer starting, while unfocused. */
  notifyTransfers: boolean;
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
  /**
   * Minutes without keyboard or mouse input before this client shows Away; 0 =
   * never. Only ever moves 'online' → 'away' and only restores what it set:
   * an explicit DND or a hand-picked Away is never touched.
   */
  autoAwayMinutes: number;
  micVolume: number;
  /** 0–1, applied to all peer audio. */
  outputVolume: number;
  muteKey: string;
  muteMode: 'hold' | 'toggle';
  /**
   * Mic muted at launch. A PREFERENCE, deliberately not a remembered transient:
   * mute is edge-driven from four sources including hold-mode keys, so quitting
   * with the key down would silently mute the next launch with nothing on screen
   * saying why. Announced for free: `mic-state` is a Local Peer mirror, which
   * reaches every new socket, so a started-muted client tells the room on join.
   */
  startMuted: boolean;
  /** Deafened at launch. See `startMuted`. */
  startDeafened: boolean;

  cameraResolution: string;
  cameraFramerate: string;
  screenResolution: string;
  screenFramerate: string;
  /** Our own views of our camera only; what peers receive is never mirrored. */
  mirrorCamera: boolean;
  /** Whether the screen-share picker starts with "share system / game audio" ticked. */
  screenShareAudio: boolean;
  videoQuality: VideoQuality;
  audioQuality: AudioQuality;
  /**
   * Mbps across ALL viewers combined: per-viewer bitrate is budget/viewers, so
   * the mesh stays safe as a room fills. 0 = unlimited (tier cap only).
   */
  uploadBudgetMbps: number;
  uiScale: number;
  /** Packaged builds only. */
  launchOnStartup: boolean;
  /**
   * Every launch opens minimized to the taskbar, MINIMIZED, never hidden: the
   * Tray is created lazily on the renderer's first set-tray-icon, so a window
   * hidden that early would have nothing to come back from.
   */
  startMinimized: boolean;
  closeBehavior: 'quit' | 'tray';
  alwaysOnTop: boolean;
  /** Read by main before `ready`, so a change applies at the next launch. */
  hardwareAcceleration: boolean;
  /** Off also clears `windowBounds`/`windowMaximized`, so re-enabling starts from the current window, not a stale rect. */
  rememberWindowBounds: boolean;
  /**
   * Last NORMAL (un-maximized) rect, or null for the default size. `width` is
   * recorded only in full view (the dock's width derives from
   * `sidebarWidthScale`) while x/y/height are shared by both modes. Always
   * clamped onto a live display before use: the window is frameless, so an
   * off-screen restore would leave no title bar to drag it back with.
   *
   * This pair is the MOST RECENT placement from any arrangement, what a first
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
  /** Every clock the app shows: chat times and the shared folder's Recent downloads. */
  timeFormat: TimeFormat;
  /**
   * Off removes this client from Space and room text chat entirely: no toggle, no panel,
   * and inbound messages are dropped before they reach the log, the badges,
   * notifications or read-aloud. Reactions ride the same wire message but are a
   * separate feature and keep working.
   */
  chatEnabled: boolean;
  /** Chat message text size in PIXELS, not a scale. One of CHAT_FONT_SIZES. */
  chatFontSize: number;
  /** PIXELS, not a scale: the panel is a fixed-width column the room flexes around. Clamped to its panel's floor..PANEL_MAX_WIDTH on read. */
  chatPanelWidth: number;
  chatShowAvatars: boolean;
  /**
   * 'off' hides embedded images entirely; 'manual' shows a click-to-load
   * placeholder. One tri-state rather than an enabled+auto pair, whose four
   * states include one meaningless combination.
   */
  chatImageDownload: 'auto' | 'manual' | 'off';
  /** Off also erases what is already stored. */
  chatHistoryPersist: boolean;
  /** ANDed with `chatHistoryPersist` for whisper threads; off also erases the stored ones. */
  whisperHistoryPersist: boolean;
  /** ANDed with `chatEnabled`: off drops inbound whispers and publishes `whispersOff`, leaving Space and room chat alone. */
  whispersEnabled: boolean;
  /** Off gives a whisper no `shownIn`, so it shows only in the Whispers tab. */
  whisperPreviews: boolean;
  /** In a room, `mentions` keeps a Space line silent unless it names you. Read-aloud ignores it: Space chat is never read in a call. */
  spaceChatInCall: 'mentions' | 'all';
  /** `${spaceId}\0${threadKey}` -> this device's own mute and nickname for a whisper thread. */
  /** `closedAt`: the thread's last message time when closed; the list hides it until a later one. */
  whisperThreadPrefs: Record<string, { muted?: boolean; name?: string; closedAt?: number }>;
  /** Highlight misspelled words using the system language dictionary. Off by default. */
  chatSpellCheck: boolean;
  /** A multiple of the 272px base, 1 to SIDEBAR_MAX_SCALE. The full sidebar's width, kept while `sidebarMini` is on. */
  sidebarWidthScale: number;
  /** The sidebar is the icon rail, in full view and the dock with a panel; the plain dock ignores it. */
  sidebarMini: boolean;
  /** Read-aloud, on the Windows speech engine (`@chickadee/win-tts`): every room and Space line, only those that mention you, or none. */
  chatTts: 'off' | 'mentions' | 'all';
  chatTtsSpeakName: boolean;
  chatTtsSpeakOwnMessages: boolean;
  chatTtsSpeakWhenFocused: boolean;
  voicePreference: VoicePreference;
  /** The voice WE hear others read in: '' each sender's own `voicePreference`, else one Windows group or voice pack voice for everyone. */
  chatTtsVoice: VoicePreference | KittenVoice;
  /** Read-aloud gain, chat and join/leave announcements alike, under the output volume. */
  ttsVolume: number;
  /** Read-aloud speaking rate, a multiplier on the Windows voice's normal speed. */
  ttsRate: number;
  /** Speak room messages into the call with the synthesized voice (needs the voice pack). */
  speakForMe: boolean;
  speakForMeVoice: KittenVoice;
  /** The Custom voice blends these two; `customVoiceBlend` is B's share. */
  customVoiceA: KittenStockVoice;
  customVoiceB: KittenStockVoice;
  customVoiceBlend: number;
  /** Multiplies each voice's own pace. */
  speakForMeRate: number;
  /** Speak only while muted or without a mic, so a line never talks over you. */
  speakForMeOnlyMuted: boolean;
  /** Also play your spoken lines to your own ear. */
  speakForMeHearSelf: boolean;
  /** base64 data URL (128×128 WebP/JPEG). */
  avatarDataUrl: string | null;
  /** '#rrggbb', or '' to fall back to the auto-assigned color. */
  accentColor: string;
  /** Custom UI accent color ('#rrggbb') or '' for default (Deep Amber). */
  uiAccentColor: string;
  /** Remembered custom '#rrggbb' picks, shared by every color picker in the app. */
  /** When true, follows the active Space's UI accent color if set. Default true. */
  useSpaceUiAccentColor: boolean;
  defaultVideoAction: 'camera' | 'screen';
  deafenKey: string;
  deafenMode: 'hold' | 'toggle';
  cameraKey: string;
  screenShareKey: string;
  watchStageKey: string;
  chatPanelKey: string;
  soundboardPanelKey: string;
  soundboardStopKey: string;
  soundboardMuteKey: string;
  ttsToggleKey: string;
  ttsStopKey: string;
  speakForMeKey: string;
  leaveRoomKey: string;
  compactModeKey: string;
  /** Toggles `status` between 'dnd' and 'online'. */
  dndKey: string;
  /** Master switch for MIDI input. Off closes the device and disables every MIDI binding. */
  midiEnabled: boolean;
  /** Keybind setting key -> MIDI note number (0–127); null or absent is unbound. */
  keybindMidiNotes: Record<string, number | null>;
  /** Sidebar-only dock: the window shrinks and the room header/grid/control-bar are hidden. */
  compactMode: boolean;
  roomsSectionCollapsed: boolean;
  hideSpaceBanner: boolean;
  /** Keeps the folder button on the rows of people sharing with you, rather than only on hover. */
  alwaysShowSharedFolderButton: boolean;
  customEmojis: string[];
  /** Words the speech engines say as a respelling; see sanitizePronunciations. */
  pronunciations: PronunciationItem[];
  quickReactions: string[];
  /** The one list both the picker's Favorites and the quick reactions use; 'off' keeps each its own. */
  sharedEmojis: 'off' | 'customEmojis' | 'quickReactions';
  /** ANDed with `reactionsButtonEnabled` for the React button: off hides it, on alone isn't sufficient. */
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
  /**
   * Where dialog-less (trusted-sender) saves land, and where the Save dialog
   * starts. '' = the OS Downloads folder. Main falls back to Downloads when the
   * path no longer exists, so an unplugged drive can't silently fail a transfer.
   */
  downloadDirectory: string;
  /** Who may put an incoming-file prompt in front of you; anyone else is declined without one. */
  incomingFiles: IncomingFilesPolicy;
  /** Upload speed cap in Mbps, shared by every file upload. 0 = unlimited. */
  uploadLimitMbps: number;
  /** Mbps that whoever sends you files is asked to stay under. 0 = unlimited. */
  downloadLimitMbps: number;
  /** `room` applies both limits only while in a room, where transfers compete with the call. */
  transferLimitScope: TransferLimitScope;
  /** A download you start from someone's shared folder asks where to save instead of landing in the download folder. */
  askWhereToSave: boolean;
  sharedFolderEnabled: boolean;
  /** The one shared folder, absolute; '' = none. Main re-validates it on every scan. */
  sharedFolderPath: string;
  /** Dot-named files and folders are left out unless this is on. */
  sharedFolderIncludeHidden: boolean;
  /** Space id -> who may browse there. A Space missing here shares nothing. */
  sharedFolderSpaces: Record<string, SharedFolderAudience>;
  /** The Trusted Folder Viewers, who may browse in every Space set to them. `displayName` is a snapshot, like autoAcceptUsers'. */
  trustedFolderViewers: { userId: string; displayName: string }[];
  /** An OS toast when someone starts downloading from you while the window is unfocused. */
  notifySharedFolder: boolean;
  /** Master switch: background manifest sync, playback and the ingest pipeline all gate on this. */
  soundboardEnabled: boolean;
  /** 0–2. Separate from `sfxVolume`: these are full-fidelity user clips, not UI chimes. */
  soundboardVolume: number;
  /** Silences clips on THIS device only; previews ignore it, and our own presses still reach the room. */
  soundboardMuted: boolean;
  /**
   * ANDed with `soundboardEnabled`, so it can never open a panel for a disabled
   * feature. Turning it off also CLOSES an open panel, which would otherwise be
   * stranded with nothing left to dismiss it.
   */
  soundboardButtonEnabled: boolean;
  soundboardPanelVisible: boolean;
  /** PIXELS: see `chatPanelWidth`. */
  soundboardPanelWidth: number;
  /** The panel region's columns, from the stage outward. Written only by drag and drop and Reset layout. */
  panelLayout: PanelColumn[];
  /** The sidebar's edge; the stage sits on its inner side and the panel region beyond. Read as `=== 'right'`, since import only checks it is a string. */
  sidebarSide: 'left' | 'right';
  /** The control bar's edge of the window; fill screen's pill stays at the bottom. Read as `=== 'top'`. */
  controlBarSide: 'bottom' | 'top';
  /** Off hides our own room tile while another tile is shown. */
  showOwnTile: boolean;
  /** Off hides tiles without a camera while any tile has one. */
  showNonVideoTiles: boolean;
  soundboardPresetsEnabled: boolean;
  /**
   * Custom clips specifically. Off does NOT delete clips already added: it
   * stops them syncing out and stops new ones being added. Presets unaffected.
   */
  soundboardCustomEnabled: boolean;
  /** Presentational and local only: hides other users' shared clips in the soundboard panel without disabling playback or background sync. */
  soundboardShowPeerSounds: boolean;
  /**
   * Section ids collapsed in the soundboard panel: 'presets', 'own', or a
   * peer's stable userId (never their session id, which is minted per socket).
   * Display only: a collapsed clip still plays and still syncs.
   */
  soundboardHiddenSections: string[];
  /**
   * Stable userIds whose soundboard triggers this client drops. Audio only:
   * their clips keep syncing and their tiles stay pressable by YOU, since a
   * trigger is gated on its sender and that sender is then you.
   */
  soundboardMutedUsers: string[];
  /** Stable userIds whose chat lines read-aloud skips on this client; their Speak for me lines are their voice. */
  chatTtsMutedUsers: string[];
  /** Presentational and local only: drops the tile color a peer picked for their clip; your own clips keep theirs. */
  soundboardShowPeerColors: boolean;
  /** Presentational and local only: hides the glyph on a peer's tiles; your own tiles keep theirs. */
  soundboardShowPeerIcons: boolean;
  /** Presentational and local only: hides the clip name on a peer's tiles; your own tiles keep theirs. */
  soundboardShowPeerLabels: boolean;
  /** Presentational and local only: never stops icons being stored, picked or advertised. */
  soundboardIconsEnabled: boolean;
  /** Presentational and local only. */
  soundboardLabelsEnabled: boolean;
  soundboardKeybindDisplay: SoundboardKeybindDisplay;
  soundboardColorSource: SoundboardColorSource;
  /** Index-aligned accelerators for the trigger POSITIONS; '' is unbound. Readers must guard with Array.isArray. */
  soundboardHotkeys: string[];
  /** Index-aligned MIDI note numbers for the same positions; null is unbound. */
  soundboardMidiNotes: (number | null)[];
  /** Group id -> accelerator; '' or absent is unbound. */
  soundboardGroupHotkeys: Record<string, string>;
  /** Group id -> MIDI note number (0–127); null or absent is unbound. */
  soundboardGroupMidiNotes: Record<string, number | null>;
  /** Index-aligned #rrggbb colours for the trigger POSITIONS; '' is uncoloured. Readers must guard with Array.isArray. */
  soundboardPositionColors: string[];
  /** Off restricts the soundboard's keys (positions, groups, Stop, Mute) to the before-input path (Chickadee focused only). */
  soundboardHotkeysGlobal: boolean;
  /** Group IDs currently collapsed in the sound catalog. Defaults to empty (all expanded). */
  soundboardCollapsedGroups: string[];
  /** The Pronunciations card's Ungrouped section; named groups keep theirs on the heading. */
  pronunciationsUngroupedCollapsed: boolean;
}

export const DEFAULT_ROOMS: SpaceRoom[] = [
  { id: 'general', label: 'General', icon: 'chat-bubble' },
  { id: 'gaming', label: 'Gaming', icon: 'gamepad' },
  { id: 'lounge', label: 'Lounge', icon: 'sofa' },
];

/**
 * The chat font-size slider's detents, px. Absolute sizes rather than a
 * percentage, so the number on the slider is the number on screen. 14 is the
 * default. The rest of the panel is sized as ratios of this one value (CSS
 * derives `--chat-font-scale` from it).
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
    removedSpaceIdentityTokens: {},
    chatVisible: false,
    noiseSuppression: 'standard',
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
    cameraDeviceId: '',
    pushToTalkKey: '',
    pttMode: 'hold',
    pttReleaseMs: 300,
    sfxEnabled: true,
    sfxVolume: 0.25,
    sfxSet: 'aurora',
    sfxJoinLeaveEnabled: true,
    sfxLeaveEnabled: true,
    sfxSpaceJoinEnabled: true,
    sfxSpaceLeaveEnabled: true,
    sfxMuteEnabled: true,
    sfxMuteOtherEnabled: true,
    sfxTransmitEnabled: false,
    sfxChatEnabled: true,
    sfxMentionEnabled: true,
    sfxDeafenEnabled: true,
    sfxModerationEnabled: true,
    sfxSpotlightEnabled: true,
    sfxScreenShareEnabled: true,
    sfxTransferEnabled: true,
    sfxSharedFolderEnabled: true,
    sfxWatchEnabled: true,
    sfxCameraEnabled: true,
    sfxPeerCameraEnabled: true,
    sfxConnectionEnabled: true,
    taskbarBadge: 'all',
    presenceTtsEnabled: false,
    presencePulseEnabled: true,
    presenceNotifyEnabled: false,
    notifyMentions: true,
    notifyWhispers: true,
    notifyTransfers: true,
    status: 'online',
    customStatusEmoji: '',
    customStatusText: '',
    customStatusExpiresAt: null,
    autoAwayMinutes: 10,
    micVolume: 1.0,
    outputVolume: 1.0,
    muteKey: '',
    muteMode: 'toggle',
    startMuted: false,
    startDeafened: false,

    cameraResolution: '720p',
    cameraFramerate: '30',
    mirrorCamera: true,
    screenResolution: '1080p',
    screenFramerate: '30',
    screenShareAudio: true,
    videoQuality: 'high',
    audioQuality: 'high',
    uploadBudgetMbps: 20,
    uiScale: 1.0,
    launchOnStartup: false,
    startMinimized: false,
    closeBehavior: 'quit',
    alwaysOnTop: false,
    hardwareAcceleration: true,
    rememberWindowBounds: true,
    windowBounds: null,
    windowMaximized: false,
    windowLayouts: {},
    theme: 'dark',
    motionPreference: 'system',
    timeFormat: 'system',
    chatEnabled: true,
    chatFontSize: 14,
    chatPanelWidth: PANEL_DEFAULT_WIDTH,
    chatShowAvatars: true,
    chatImageDownload: 'auto',
    chatHistoryPersist: true,
    whisperHistoryPersist: true,
    whispersEnabled: true,
    whisperPreviews: true,
    spaceChatInCall: 'mentions',
    whisperThreadPrefs: {},
    chatSpellCheck: false,
    sidebarWidthScale: 1.0,
    sidebarMini: false,
    chatTts: 'off',
    chatTtsSpeakName: true,
    chatTtsSpeakOwnMessages: true,
    chatTtsSpeakWhenFocused: true,
    voicePreference: '',
    chatTtsVoice: '',
    ttsVolume: 1,
    ttsRate: 1,
    speakForMe: false,
    speakForMeVoice: 'Julian',
    customVoiceA: 'Leo',
    customVoiceB: 'Bruno',
    customVoiceBlend: 0.5,
    speakForMeRate: 1,
    speakForMeOnlyMuted: false,
    speakForMeHearSelf: true,
    avatarDataUrl: null,
    accentColor: '',
    uiAccentColor: '',
    useSpaceUiAccentColor: true,
    defaultVideoAction: 'screen',
    deafenKey: '',
    deafenMode: 'toggle',
    cameraKey: '',
    screenShareKey: '',
    watchStageKey: '',
    chatPanelKey: '',
    soundboardPanelKey: '',
    soundboardStopKey: '',
    soundboardMuteKey: '',
    ttsToggleKey: '',
    ttsStopKey: '',
    speakForMeKey: '',
    leaveRoomKey: '',
    compactModeKey: '',
    dndKey: '',
    midiEnabled: false,
    keybindMidiNotes: {},
    compactMode: false,
    roomsSectionCollapsed: false,
    hideSpaceBanner: false,
    alwaysShowSharedFolderButton: true,
    customEmojis: [],
    pronunciations: [],
    quickReactions: [...DEFAULT_QUICK_REACTIONS],
    sharedEmojis: 'off',
    reactionsEnabled: true,
    reactionsButtonEnabled: true,
    autoAcceptEnabled: true,
    autoAcceptUsers: [],
    downloadDirectory: '',
    incomingFiles: 'everyone',
    uploadLimitMbps: 5,
    downloadLimitMbps: 25,
    transferLimitScope: 'room',
    askWhereToSave: false,
    sharedFolderEnabled: false,
    sharedFolderPath: '',
    sharedFolderIncludeHidden: false,
    sharedFolderSpaces: {},
    trustedFolderViewers: [],
    notifySharedFolder: true,
    soundboardEnabled: true,
    soundboardVolume: 0.5,
    soundboardMuted: false,
    soundboardButtonEnabled: true,
    soundboardPanelVisible: false,
    soundboardPanelWidth: PANEL_DEFAULT_WIDTH,
    panelLayout: DEFAULT_PANEL_LAYOUT,
    sidebarSide: 'left',
    controlBarSide: 'bottom',
    showOwnTile: true,
    showNonVideoTiles: true,
    soundboardPresetsEnabled: true,
    soundboardCustomEnabled: true,
    soundboardShowPeerSounds: true,
    soundboardHiddenSections: [],
    soundboardMutedUsers: [],
    chatTtsMutedUsers: [],
    soundboardShowPeerColors: false,
    soundboardShowPeerIcons: false,
    soundboardShowPeerLabels: true,
    soundboardIconsEnabled: true,
    soundboardLabelsEnabled: true,
    soundboardKeybindDisplay: 'off',
    soundboardColorSource: 'clip',
    soundboardHotkeys: [],
    soundboardMidiNotes: [],
    soundboardGroupHotkeys: {},
    soundboardGroupMidiNotes: {},
    soundboardPositionColors: [],
    soundboardHotkeysGlobal: true,
    soundboardCollapsedGroups: [],
    pronunciationsUngroupedCollapsed: false,
  };
}

/**
 * Whether "Reset to defaults" touches a key. `preserve` is for things a reset
 * must not destroy (identity, the user's Spaces, and content they authored)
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
  // The user's Spaces and how to reach them. Wiping these is unrecoverable:
  // an invite code can't be re-derived from nothing.
  spaces: 'preserve',
  activeSpaceId: 'preserve',
  removedSpaceIdentityTokens: 'preserve',
  // Authored content and per-person data, not preferences.
  customStatusEmoji: 'preserve',
  customStatusText: 'preserve',
  customStatusExpiresAt: 'preserve',
  customEmojis: 'preserve',
  pronunciations: 'preserve',
  peerVolumes: 'preserve',
  peerScreenVolumes: 'preserve',
  autoAcceptUsers: 'preserve',
  trustedFolderViewers: 'preserve',
  // Window geometry has its own dedicated "Reset layout & sizes" control, so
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
  cameraDeviceId: 'reset',
  pushToTalkKey: 'reset',
  pttMode: 'reset',
  pttReleaseMs: 'reset',
  sfxEnabled: 'reset',
  sfxVolume: 'reset',
  sfxSet: 'reset',
  sfxJoinLeaveEnabled: 'reset',
  sfxLeaveEnabled: 'reset',
  sfxSpaceJoinEnabled: 'reset',
  sfxSpaceLeaveEnabled: 'reset',
  sfxMuteEnabled: 'reset',
  sfxMuteOtherEnabled: 'reset',
  sfxTransmitEnabled: 'reset',
  sfxChatEnabled: 'reset',
  sfxMentionEnabled: 'reset',
  sfxDeafenEnabled: 'reset',
  sfxModerationEnabled: 'reset',
  sfxSpotlightEnabled: 'reset',
  sfxScreenShareEnabled: 'reset',
  sfxTransferEnabled: 'reset',
  sfxSharedFolderEnabled: 'reset',
  sfxWatchEnabled: 'reset',
  sfxCameraEnabled: 'reset',
  sfxPeerCameraEnabled: 'reset',
  sfxConnectionEnabled: 'reset',
  taskbarBadge: 'reset',
  presenceTtsEnabled: 'reset',
  presencePulseEnabled: 'reset',
  presenceNotifyEnabled: 'reset',
  notifyMentions: 'reset',
  notifyWhispers: 'reset',
  notifyTransfers: 'reset',
  status: 'reset',
  autoAwayMinutes: 'reset',
  micVolume: 'reset',
  outputVolume: 'reset',
  muteKey: 'reset',
  muteMode: 'reset',
  startMuted: 'reset',
  startDeafened: 'reset',
  cameraResolution: 'reset',
  cameraFramerate: 'reset',
  mirrorCamera: 'reset',
  screenResolution: 'reset',
  screenFramerate: 'reset',
  screenShareAudio: 'reset',
  videoQuality: 'reset',
  audioQuality: 'reset',
  uploadBudgetMbps: 'reset',
  uiScale: 'reset',
  launchOnStartup: 'reset',
  startMinimized: 'reset',
  closeBehavior: 'reset',
  alwaysOnTop: 'reset',
  hardwareAcceleration: 'reset',
  rememberWindowBounds: 'reset',
  theme: 'reset',
  motionPreference: 'reset',
  timeFormat: 'reset',
  chatEnabled: 'reset',
  chatFontSize: 'reset',
  chatPanelWidth: 'reset',
  chatShowAvatars: 'reset',
  chatImageDownload: 'reset',
  chatHistoryPersist: 'reset',
  whisperHistoryPersist: 'reset',
  whispersEnabled: 'reset',
  whisperPreviews: 'reset',
  spaceChatInCall: 'reset',
  // Per-thread choices, like soundboardMutedUsers: a reset must not un-mute a thread.
  whisperThreadPrefs: 'preserve',
  chatSpellCheck: 'reset',
  sidebarWidthScale: 'reset',
  sidebarMini: 'reset',
  chatTts: 'reset',
  chatTtsSpeakName: 'reset',
  chatTtsSpeakOwnMessages: 'reset',
  chatTtsSpeakWhenFocused: 'reset',
  voicePreference: 'reset',
  chatTtsVoice: 'reset',
  ttsVolume: 'reset',
  ttsRate: 'reset',
  speakForMe: 'reset',
  speakForMeVoice: 'reset',
  customVoiceA: 'reset',
  customVoiceB: 'reset',
  customVoiceBlend: 'reset',
  speakForMeRate: 'reset',
  speakForMeOnlyMuted: 'reset',
  speakForMeHearSelf: 'reset',
  uiAccentColor: 'reset',
  useSpaceUiAccentColor: 'reset',
  defaultVideoAction: 'reset',
  deafenKey: 'reset',
  deafenMode: 'reset',
  cameraKey: 'reset',
  screenShareKey: 'reset',
  watchStageKey: 'reset',
  chatPanelKey: 'reset',
  soundboardPanelKey: 'reset',
  soundboardStopKey: 'reset',
  soundboardMuteKey: 'reset',
  ttsToggleKey: 'reset',
  ttsStopKey: 'reset',
  speakForMeKey: 'reset',
  leaveRoomKey: 'reset',
  compactModeKey: 'reset',
  dndKey: 'reset',
  midiEnabled: 'reset',
  keybindMidiNotes: 'reset',
  compactMode: 'reset',
  roomsSectionCollapsed: 'reset',
  hideSpaceBanner: 'reset',
  alwaysShowSharedFolderButton: 'reset',
  quickReactions: 'reset',
  sharedEmojis: 'reset',
  reactionsEnabled: 'reset',
  reactionsButtonEnabled: 'reset',
  autoAcceptEnabled: 'reset',
  downloadDirectory: 'reset',
  incomingFiles: 'reset',
  uploadLimitMbps: 'reset',
  downloadLimitMbps: 'reset',
  transferLimitScope: 'reset',
  askWhereToSave: 'reset',
  // Resetting stops sharing: the safe direction, and a fresh pick is one click.
  sharedFolderEnabled: 'reset',
  sharedFolderPath: 'reset',
  sharedFolderIncludeHidden: 'reset',
  sharedFolderSpaces: 'reset',
  notifySharedFolder: 'reset',
  soundboardEnabled: 'reset',
  soundboardVolume: 'reset',
  soundboardMuted: 'reset',
  soundboardButtonEnabled: 'reset',
  soundboardPanelVisible: 'reset',
  soundboardPanelWidth: 'reset',
  panelLayout: 'reset',
  sidebarSide: 'reset',
  controlBarSide: 'reset',
  showOwnTile: 'reset',
  showNonVideoTiles: 'reset',
  soundboardPresetsEnabled: 'reset',
  soundboardCustomEnabled: 'reset',
  soundboardShowPeerSounds: 'reset',
  soundboardHiddenSections: 'reset',
  // Per-person data, like peerVolumes: a reset must not silently un-mute
  // everyone the user deliberately muted.
  soundboardMutedUsers: 'preserve',
  chatTtsMutedUsers: 'preserve',
  soundboardShowPeerColors: 'reset',
  soundboardShowPeerIcons: 'reset',
  soundboardShowPeerLabels: 'reset',
  soundboardIconsEnabled: 'reset',
  soundboardLabelsEnabled: 'reset',
  soundboardKeybindDisplay: 'reset',
  soundboardColorSource: 'reset',
  soundboardHotkeys: 'reset',
  soundboardMidiNotes: 'reset',
  soundboardGroupHotkeys: 'reset',
  soundboardGroupMidiNotes: 'reset',
  soundboardPositionColors: 'reset',
  soundboardHotkeysGlobal: 'reset',
  soundboardCollapsedGroups: 'reset',
  pronunciationsUngroupedCollapsed: 'reset',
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

/**
 * Whether a key travels in a settings backup. A THIRD total map, because reset
 * answers a different question: `peerVolumes` is preserve-on-reset and should
 * export, `userId` is preserve-on-reset and must never. `skip` is identity
 * (`userId`), anything bound to THIS machine (device ids, window geometry, the
 * download folder), transient view state, and per-connection ordering hints.
 * `spaces` exports with every `identityToken` stripped: the token only proves
 * you may claim a `userId` the backup does not carry, so it is worthless on
 * another machine and a credential on this one.
 */
export type SettingExportPolicy = 'export' | 'skip';

export const SETTING_EXPORT_POLICY: Record<keyof PersistedSettings, SettingExportPolicy> = {
  userId: 'skip',
  activeSpaceId: 'skip',
  removedSpaceIdentityTokens: 'skip',
  inputDeviceId: 'skip',
  outputDeviceId: 'skip',
  cameraDeviceId: 'skip',
  windowBounds: 'skip',
  windowMaximized: 'skip',
  windowLayouts: 'skip',
  downloadDirectory: 'skip',
  chatVisible: 'skip',
  compactMode: 'skip',
  soundboardPanelVisible: 'skip',
  roomsSectionCollapsed: 'skip',
  soundboardHiddenSections: 'skip',
  status: 'skip',

  displayName: 'export',
  spaces: 'export',
  noiseSuppression: 'export',
  echoCancellation: 'export',
  autoGainControl: 'export',
  normalizeVoices: 'export',
  peerVolumes: 'export',
  peerScreenVolumes: 'export',
  soundboardMutedUsers: 'export',
  chatTtsMutedUsers: 'export',
  inputMode: 'export',
  vadThreshold: 'export',
  vadReleaseMs: 'export',
  pushToTalkKey: 'export',
  pttMode: 'export',
  pttReleaseMs: 'export',
  sfxEnabled: 'export',
  sfxVolume: 'export',
  sfxSet: 'export',
  sfxJoinLeaveEnabled: 'export',
  sfxLeaveEnabled: 'export',
  sfxSpaceJoinEnabled: 'export',
  sfxSpaceLeaveEnabled: 'export',
  sfxMuteEnabled: 'export',
  sfxMuteOtherEnabled: 'export',
  sfxTransmitEnabled: 'export',
  sfxChatEnabled: 'export',
  sfxMentionEnabled: 'export',
  sfxDeafenEnabled: 'export',
  sfxModerationEnabled: 'export',
  sfxSpotlightEnabled: 'export',
  sfxScreenShareEnabled: 'export',
  sfxTransferEnabled: 'export',
  sfxSharedFolderEnabled: 'export',
  sfxWatchEnabled: 'export',
  sfxCameraEnabled: 'export',
  sfxPeerCameraEnabled: 'export',
  sfxConnectionEnabled: 'export',
  taskbarBadge: 'export',
  presenceTtsEnabled: 'export',
  presencePulseEnabled: 'export',
  presenceNotifyEnabled: 'export',
  notifyMentions: 'export',
  notifyWhispers: 'export',
  notifyTransfers: 'export',
  customStatusEmoji: 'export',
  customStatusText: 'export',
  customStatusExpiresAt: 'export',
  autoAwayMinutes: 'export',
  micVolume: 'export',
  outputVolume: 'export',
  muteKey: 'export',
  muteMode: 'export',
  startMuted: 'export',
  startDeafened: 'export',
  cameraResolution: 'export',
  cameraFramerate: 'export',
  mirrorCamera: 'export',
  screenResolution: 'export',
  screenFramerate: 'export',
  screenShareAudio: 'export',
  videoQuality: 'export',
  audioQuality: 'export',
  uploadBudgetMbps: 'export',
  uiScale: 'export',
  launchOnStartup: 'export',
  startMinimized: 'export',
  closeBehavior: 'export',
  alwaysOnTop: 'export',
  // A GPU driver problem belongs to one machine.
  hardwareAcceleration: 'skip',
  rememberWindowBounds: 'export',
  theme: 'export',
  motionPreference: 'export',
  timeFormat: 'export',
  chatEnabled: 'export',
  chatFontSize: 'export',
  chatPanelWidth: 'export',
  chatShowAvatars: 'export',
  chatImageDownload: 'export',
  chatHistoryPersist: 'export',
  whisperHistoryPersist: 'export',
  whispersEnabled: 'export',
  whisperPreviews: 'export',
  spaceChatInCall: 'export',
  // Keyed to thread logs, which never leave this machine.
  whisperThreadPrefs: 'skip',
  chatSpellCheck: 'export',
  sidebarWidthScale: 'export',
  sidebarMini: 'export',
  chatTts: 'export',
  chatTtsSpeakName: 'export',
  chatTtsSpeakOwnMessages: 'export',
  chatTtsSpeakWhenFocused: 'export',
  voicePreference: 'export',
  chatTtsVoice: 'export',
  ttsVolume: 'export',
  ttsRate: 'export',
  speakForMe: 'export',
  speakForMeVoice: 'export',
  customVoiceA: 'export',
  customVoiceB: 'export',
  customVoiceBlend: 'export',
  speakForMeRate: 'export',
  speakForMeOnlyMuted: 'export',
  speakForMeHearSelf: 'export',
  avatarDataUrl: 'export',
  accentColor: 'export',
  uiAccentColor: 'export',
  useSpaceUiAccentColor: 'export',
  defaultVideoAction: 'export',
  deafenKey: 'export',
  deafenMode: 'export',
  cameraKey: 'export',
  screenShareKey: 'export',
  watchStageKey: 'export',
  chatPanelKey: 'export',
  soundboardPanelKey: 'export',
  soundboardStopKey: 'export',
  soundboardMuteKey: 'export',
  ttsToggleKey: 'export',
  ttsStopKey: 'export',
  speakForMeKey: 'export',
  leaveRoomKey: 'export',
  compactModeKey: 'export',
  dndKey: 'export',
  midiEnabled: 'export',
  keybindMidiNotes: 'export',
  hideSpaceBanner: 'export',
  alwaysShowSharedFolderButton: 'export',
  customEmojis: 'export',
  pronunciations: 'export',
  quickReactions: 'export',
  sharedEmojis: 'export',
  reactionsEnabled: 'export',
  reactionsButtonEnabled: 'export',
  autoAcceptEnabled: 'export',
  autoAcceptUsers: 'export',
  incomingFiles: 'export',
  uploadLimitMbps: 'export',
  downloadLimitMbps: 'export',
  transferLimitScope: 'export',
  askWhereToSave: 'export',
  // A restored backup must never expose a folder on a new machine: sharing is
  // switched on, pointed and scoped there deliberately.
  sharedFolderEnabled: 'skip',
  sharedFolderPath: 'skip',
  sharedFolderIncludeHidden: 'export',
  sharedFolderSpaces: 'skip',
  trustedFolderViewers: 'export',
  notifySharedFolder: 'export',
  soundboardEnabled: 'export',
  soundboardVolume: 'export',
  soundboardMuted: 'export',
  soundboardButtonEnabled: 'export',
  soundboardPanelWidth: 'export',
  panelLayout: 'export',
  sidebarSide: 'export',
  controlBarSide: 'export',
  showOwnTile: 'export',
  showNonVideoTiles: 'export',
  soundboardPresetsEnabled: 'export',
  soundboardCustomEnabled: 'export',
  soundboardShowPeerSounds: 'export',
  soundboardShowPeerColors: 'export',
  soundboardShowPeerIcons: 'export',
  soundboardShowPeerLabels: 'export',
  soundboardIconsEnabled: 'export',
  soundboardLabelsEnabled: 'export',
  soundboardKeybindDisplay: 'export',
  soundboardColorSource: 'export',
  soundboardHotkeys: 'export',
  soundboardMidiNotes: 'export',
  soundboardGroupHotkeys: 'export',
  soundboardGroupMidiNotes: 'export',
  soundboardPositionColors: 'export',
  soundboardHotkeysGlobal: 'export',
  soundboardCollapsedGroups: 'skip',
  pronunciationsUngroupedCollapsed: 'skip',
};

export const SETTINGS_BACKUP_KIND = 'chickadee-settings-backup';
/** A backup that also carries its identity: Move to another PC's file. */
export const IDENTITY_BACKUP_KIND = 'chickadee-identity';

/** Who this PC is: its userId, and its identity token for every Space it ever joined, removed ones included. */
export interface IdentityBackup {
  userId: string;
  tokens: Record<string, string>;
}

export interface SettingsBackup {
  kind: typeof SETTINGS_BACKUP_KIND | typeof IDENTITY_BACKUP_KIND;
  version: 1;
  exportedAt: string;
  settings: Partial<PersistedSettings>;
  /** Only in an IDENTITY_BACKUP_KIND file. */
  identity?: IdentityBackup;
}

/**
 * Both fields are obligations this machine owes one server, worthless anywhere
 * else: a token re-minted against an existing binding locks the user out of
 * their own Space, and a restored `pending` would push a months-old edit to
 * everyone on the next join.
 */
function stripIdentity(spaces: SpaceInfo[]): SpaceInfo[] {
  return spaces.map(({ identityToken: _token, pending: _pending, ...rest }) => rest);
}

/** The exportable subset of `s`, tokens stripped from every Space. */
export function exportableSettings(s: PersistedSettings): Partial<PersistedSettings> {
  const out: Partial<PersistedSettings> = {};
  for (const key of Object.keys(s) as (keyof PersistedSettings)[]) {
    if (SETTING_EXPORT_POLICY[key] === 'export') (out as Record<string, unknown>)[key] = s[key];
  }
  if (out.spaces) out.spaces = stripIdentity(out.spaces);
  return out;
}

/**
 * What a problem report's settings snapshot carries of a key. A FOURTH total
 * map, because a report answers a different question than a backup:
 * `hardwareAcceleration` stays out of an export, yet it explains a GPU crash.
 * `count` is for anything naming other users or holding authored content (the
 * report holds only how many); `omit` is identity, paths, and machine or
 * session state; a function reports a summary of the value.
 */
export type SettingReportPolicy = 'include' | 'count' | 'omit';

const summarizeSpaces = (spaces: SpaceInfo[]) => ({
  count: spaces.length,
  customServer: spaces.filter((sp) => sp.customSignalingUrl).length,
  withFallbacks: spaces.filter((sp) => sp.fallbackSignalingUrls?.some(Boolean)).length,
});

export const SETTING_REPORT_POLICY: {
  [K in keyof PersistedSettings]: SettingReportPolicy | ((value: PersistedSettings[K]) => unknown);
} = {
  userId: 'omit',
  activeSpaceId: 'omit',
  removedSpaceIdentityTokens: 'omit',
  inputDeviceId: 'omit',
  outputDeviceId: 'omit',
  cameraDeviceId: 'omit',
  windowBounds: 'omit',
  windowMaximized: 'omit',
  windowLayouts: 'omit',
  downloadDirectory: 'omit',
  chatVisible: 'omit',
  compactMode: 'omit',
  soundboardPanelVisible: 'omit',
  roomsSectionCollapsed: 'omit',
  customStatusExpiresAt: 'omit',
  soundboardHiddenSections: 'omit',
  status: 'omit',
  displayName: 'omit',
  spaces: summarizeSpaces,
  noiseSuppression: 'include',
  echoCancellation: 'include',
  autoGainControl: 'include',
  normalizeVoices: 'include',
  peerVolumes: 'count',
  peerScreenVolumes: 'count',
  soundboardMutedUsers: 'count',
  chatTtsMutedUsers: 'count',
  inputMode: 'include',
  vadThreshold: 'include',
  vadReleaseMs: 'include',
  pushToTalkKey: 'include',
  pttMode: 'include',
  pttReleaseMs: 'include',
  sfxEnabled: 'include',
  sfxVolume: 'include',
  sfxSet: 'include',
  sfxJoinLeaveEnabled: 'include',
  sfxLeaveEnabled: 'include',
  sfxSpaceJoinEnabled: 'include',
  sfxSpaceLeaveEnabled: 'include',
  sfxMuteEnabled: 'include',
  sfxMuteOtherEnabled: 'include',
  sfxTransmitEnabled: 'include',
  sfxChatEnabled: 'include',
  sfxMentionEnabled: 'include',
  sfxDeafenEnabled: 'include',
  sfxModerationEnabled: 'include',
  sfxSpotlightEnabled: 'include',
  sfxScreenShareEnabled: 'include',
  sfxTransferEnabled: 'include',
  sfxSharedFolderEnabled: 'include',
  sfxWatchEnabled: 'include',
  sfxCameraEnabled: 'include',
  sfxPeerCameraEnabled: 'include',
  sfxConnectionEnabled: 'include',
  taskbarBadge: 'include',
  presenceTtsEnabled: 'include',
  presencePulseEnabled: 'include',
  presenceNotifyEnabled: 'include',
  notifyMentions: 'include',
  notifyWhispers: 'include',
  notifyTransfers: 'include',
  customStatusEmoji: 'omit',
  customStatusText: 'omit',
  autoAwayMinutes: 'include',
  micVolume: 'include',
  outputVolume: 'include',
  muteKey: 'include',
  muteMode: 'include',
  startMuted: 'include',
  startDeafened: 'include',
  cameraResolution: 'include',
  cameraFramerate: 'include',
  mirrorCamera: 'include',
  screenResolution: 'include',
  screenFramerate: 'include',
  screenShareAudio: 'include',
  videoQuality: 'include',
  audioQuality: 'include',
  uploadBudgetMbps: 'include',
  uiScale: 'include',
  launchOnStartup: 'include',
  startMinimized: 'include',
  closeBehavior: 'include',
  alwaysOnTop: 'include',
  hardwareAcceleration: 'include',
  rememberWindowBounds: 'include',
  theme: 'include',
  motionPreference: 'include',
  timeFormat: 'include',
  chatEnabled: 'include',
  chatFontSize: 'include',
  chatPanelWidth: 'include',
  chatShowAvatars: 'include',
  chatImageDownload: 'include',
  chatHistoryPersist: 'include',
  whisperHistoryPersist: 'include',
  whispersEnabled: 'include',
  whisperPreviews: 'include',
  spaceChatInCall: 'include',
  whisperThreadPrefs: 'omit',
  chatSpellCheck: 'include',
  sidebarWidthScale: 'include',
  sidebarMini: 'include',
  chatTts: 'include',
  chatTtsSpeakName: 'include',
  chatTtsSpeakOwnMessages: 'include',
  chatTtsSpeakWhenFocused: 'include',
  voicePreference: 'include',
  chatTtsVoice: 'include',
  ttsVolume: 'include',
  ttsRate: 'include',
  speakForMe: 'include',
  speakForMeVoice: 'include',
  customVoiceA: 'include',
  customVoiceB: 'include',
  customVoiceBlend: 'include',
  speakForMeRate: 'include',
  speakForMeOnlyMuted: 'include',
  speakForMeHearSelf: 'include',
  avatarDataUrl: 'omit',
  accentColor: 'include',
  uiAccentColor: 'include',
  useSpaceUiAccentColor: 'include',
  defaultVideoAction: 'include',
  deafenKey: 'include',
  deafenMode: 'include',
  cameraKey: 'include',
  screenShareKey: 'include',
  watchStageKey: 'include',
  chatPanelKey: 'include',
  soundboardPanelKey: 'include',
  soundboardStopKey: 'include',
  soundboardMuteKey: 'include',
  ttsToggleKey: 'include',
  ttsStopKey: 'include',
  speakForMeKey: 'include',
  leaveRoomKey: 'include',
  compactModeKey: 'include',
  dndKey: 'include',
  midiEnabled: 'include',
  keybindMidiNotes: 'include',
  hideSpaceBanner: 'include',
  alwaysShowSharedFolderButton: 'include',
  customEmojis: 'count',
  pronunciations: 'count',
  quickReactions: 'include',
  sharedEmojis: 'include',
  reactionsEnabled: 'include',
  reactionsButtonEnabled: 'include',
  autoAcceptEnabled: 'include',
  autoAcceptUsers: 'count',
  incomingFiles: 'include',
  uploadLimitMbps: 'include',
  downloadLimitMbps: 'include',
  transferLimitScope: 'include',
  askWhereToSave: 'include',
  sharedFolderEnabled: 'omit',
  sharedFolderPath: 'omit',
  sharedFolderIncludeHidden: 'include',
  sharedFolderSpaces: 'omit',
  trustedFolderViewers: 'count',
  notifySharedFolder: 'include',
  soundboardEnabled: 'include',
  soundboardVolume: 'include',
  soundboardMuted: 'include',
  soundboardButtonEnabled: 'include',
  soundboardPanelWidth: 'include',
  panelLayout: 'include',
  sidebarSide: 'include',
  controlBarSide: 'include',
  showOwnTile: 'include',
  showNonVideoTiles: 'include',
  soundboardPresetsEnabled: 'include',
  soundboardCustomEnabled: 'include',
  soundboardShowPeerSounds: 'include',
  soundboardShowPeerColors: 'include',
  soundboardShowPeerIcons: 'include',
  soundboardShowPeerLabels: 'include',
  soundboardIconsEnabled: 'include',
  soundboardLabelsEnabled: 'include',
  soundboardKeybindDisplay: 'include',
  soundboardColorSource: 'include',
  soundboardHotkeys: 'include',
  soundboardMidiNotes: 'include',
  soundboardGroupHotkeys: 'count',
  soundboardGroupMidiNotes: 'count',
  soundboardPositionColors: 'include',
  soundboardHotkeysGlobal: 'include',
  soundboardCollapsedGroups: 'omit',
  pronunciationsUngroupedCollapsed: 'omit',
};

/** The settings a problem report may carry, each key as `SETTING_REPORT_POLICY` says. */
export function diagnosticSettings(s: PersistedSettings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(s) as (keyof PersistedSettings)[]) {
    const policy: unknown = SETTING_REPORT_POLICY[key];
    const value: unknown = s[key];
    if (policy === 'include') out[key] = value;
    else if (policy === 'count') out[key] = Array.isArray(value) ? value.length : Object.keys(value as object).length;
    else if (typeof policy === 'function') out[key] = policy(value);
  }
  return out;
}

/** Every string in the settings that identifies the user or reaches a server as a credential, for scrubbing free text. */
export function settingsSecrets(s: PersistedSettings): string[] {
  const secrets: (string | undefined)[] = [
    s.userId,
    s.displayName,
    s.customStatusText,
    ...Object.values(s.removedSpaceIdentityTokens),
  ];
  for (const sp of s.spaces) {
    secrets.push(sp.id, sp.name, sp.spaceKey, sp.joinSecret, sp.identityToken, sp.customSignalingUrl, ...(sp.fallbackSignalingUrls ?? []));
  }
  return secrets.filter((v): v is string => typeof v === 'string' && v !== '');
}

export function buildSettingsBackup(s: PersistedSettings, now: Date = new Date()): SettingsBackup {
  return { kind: SETTINGS_BACKUP_KIND, version: 1, exportedAt: now.toISOString(), settings: exportableSettings(s) };
}

/** The backup plus the identity that `exportableSettings` strips, so another PC can be this one. */
export function buildIdentityBackup(s: PersistedSettings, now: Date = new Date()): SettingsBackup {
  const tokens = { ...s.removedSpaceIdentityTokens };
  for (const sp of s.spaces) if (sp.identityToken) tokens[sp.id] = sp.identityToken;
  return { ...buildSettingsBackup(s, now), kind: IDENTITY_BACKUP_KIND, identity: { userId: s.userId, tokens } };
}

/**
 * The identity a move file carries, or null for any other file. Held to the
 * rules a server holds a join to, and all or nothing: half an identity would
 * claim some Spaces as the user and re-mint tokens against the rest.
 */
export function readIdentityBackup(raw: unknown): IdentityBackup | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { kind, identity } = raw as Record<string, unknown>;
  if (kind !== IDENTITY_BACKUP_KIND || typeof identity !== 'object' || identity === null) return null;
  const { userId, tokens } = identity as Record<string, unknown>;
  const id = clampString(userId, MAX_ID_LEN);
  if (!id || id !== userId || typeof tokens !== 'object' || tokens === null) return null;
  const out: Record<string, string> = {};
  for (const [spaceId, token] of Object.entries(tokens)) {
    const safe = sanitizeIdentityToken(token);
    if (!safe || sanitizeSpaceOrRoomId(spaceId) !== spaceId) return null;
    out[spaceId] = safe;
  }
  return { userId: id, tokens: out };
}

const KITTEN_STOCK_OPTIONS: Record<KittenStockVoice, true> = { Bella: true, Luna: true, Rosie: true, Kiki: true, Jasper: true, Bruno: true, Hugo: true, Leo: true };

/** A setting whose type is a union of string literals. */
type OptionSettingKey = {
  [K in keyof PersistedSettings]: PersistedSettings[K] extends string ? (string extends PersistedSettings[K] ? never : K) : never;
}[keyof PersistedSettings];

/**
 * Every value each union setting may hold, total over those settings and exact for each, so neither a new
 * one nor a value added or removed can compile undecided. Load and Import read anything else as the default,
 * so a removed option needs no fallback in its readers.
 */
export const SETTING_OPTIONS: { [K in OptionSettingKey]: Record<PersistedSettings[K], true> } = {
  noiseSuppression: { off: true, standard: true, strong: true },
  inputMode: { voice: true, ptt: true },
  pttMode: { hold: true, toggle: true },
  taskbarBadge: { all: true, pings: true, off: true },
  status: { online: true, away: true, dnd: true, invisible: true },
  muteMode: { hold: true, toggle: true },
  videoQuality: { max: true, high: true, balanced: true, saver: true },
  audioQuality: { high: true, balanced: true, saver: true },
  closeBehavior: { quit: true, tray: true },
  theme: { light: true, dark: true },
  motionPreference: { system: true, full: true, reduced: true },
  timeFormat: { system: true, '12h': true, '24h': true },
  voicePreference: { '': true, female: true, male: true },
  chatTtsVoice: { '': true, female: true, male: true, Rose: true, Lilly: true, Julian: true, Milo: true, Custom: true },
  speakForMeVoice: { Rose: true, Lilly: true, Julian: true, Milo: true, Custom: true },
  customVoiceA: KITTEN_STOCK_OPTIONS,
  customVoiceB: KITTEN_STOCK_OPTIONS,
  sfxSet: { aurora: true, arcade: true, kalimba: true },
  chatImageDownload: { auto: true, manual: true, off: true },
  spaceChatInCall: { mentions: true, all: true },
  chatTts: { off: true, mentions: true, all: true },
  defaultVideoAction: { camera: true, screen: true },
  deafenMode: { hold: true, toggle: true },
  sharedEmojis: { off: true, customEmojis: true, quickReactions: true },
  incomingFiles: { everyone: true, trusted: true, nobody: true },
  transferLimitScope: { room: true, always: true },
  sidebarSide: { left: true, right: true },
  controlBarSide: { bottom: true, top: true },
  soundboardKeybindDisplay: { off: true, icon: true, label: true },
  soundboardColorSource: { clip: true, position: true },
};

/** A setting typed as a plain number. */
type NumberSettingKey = {
  [K in keyof PersistedSettings]: PersistedSettings[K] extends number ? K : never;
}[keyof PersistedSettings];

const PANEL_WIDTH_RANGE = [PANEL_MIN_WIDTH_PER_TEXT_PX * CHAT_FONT_SIZES[0], PANEL_MAX_WIDTH] as const;

/**
 * The inclusive [min, max] each numeric setting's control can reach, total over those settings so a new one
 * cannot compile without its bounds. Load and Import read a number outside them as the default, as they read
 * an unknown option.
 */
export const SETTING_RANGES: { [K in NumberSettingKey]: readonly [min: number, max: number] } = {
  vadThreshold: [0, 1],
  vadReleaseMs: [100, 3000],
  pttReleaseMs: [0, 1000],
  sfxVolume: [0, 1],
  autoAwayMinutes: [0, 60],
  micVolume: [0, 2],
  outputVolume: [0, 2],
  uploadBudgetMbps: [0, 100],
  uiScale: [0.8, 1.5],
  chatFontSize: [CHAT_FONT_SIZES[0], CHAT_FONT_SIZES[CHAT_FONT_SIZES.length - 1]],
  chatPanelWidth: PANEL_WIDTH_RANGE,
  sidebarWidthScale: [1, SIDEBAR_MAX_SCALE],
  uploadLimitMbps: [0, 50],
  downloadLimitMbps: [0, 100],
  soundboardVolume: [0, 1],
  ttsVolume: [0, 1],
  ttsRate: [0.5, 2],
  speakForMeRate: [0.8, 1.3],
  customVoiceBlend: [0, 1],
  soundboardPanelWidth: PANEL_WIDTH_RANGE,
};

/** A setting typed as a list. */
type ArraySettingKey = {
  [K in keyof PersistedSettings]-?: PersistedSettings[K] extends readonly unknown[] ? K : never;
}[keyof PersistedSettings];

/**
 * What each list setting's entries must be, total over those settings: Load and Import keep only `'string'`
 * entries of a string list, and leave a `'sanitized'` list to its own sanitizer. The positional soundboard
 * lists are `'sanitized'` because dropping a bad slot would shift every later binding onto another clip;
 * their per-slot normalizers fix each slot in place.
 */
export const SETTING_ARRAY_ENTRIES: {
  [K in ArraySettingKey]: PersistedSettings[K] extends readonly string[] ? 'string' | 'sanitized' : 'sanitized';
} = {
  spaces: 'sanitized',
  customEmojis: 'string',
  pronunciations: 'sanitized',
  quickReactions: 'string',
  autoAcceptUsers: 'sanitized',
  trustedFolderViewers: 'sanitized',
  panelLayout: 'sanitized',
  soundboardHiddenSections: 'string',
  soundboardMutedUsers: 'string',
  chatTtsMutedUsers: 'string',
  soundboardHotkeys: 'sanitized',
  soundboardMidiNotes: 'sanitized',
  soundboardPositionColors: 'sanitized',
  soundboardCollapsedGroups: 'string',
};

/**
 * The value to store under `key`, or undefined when it may not be stored: the type of its schema default
 * `reference` (a null default allows null or a string) and, for a union setting, one of its `SETTING_OPTIONS`;
 * for a numeric one, within its `SETTING_RANGES`; for a list, only the entries its `SETTING_ARRAY_ENTRIES` keeps.
 */
export function sameShape(value: unknown, reference: unknown, key: keyof PersistedSettings): unknown {
  if (reference === null) return value === null || typeof value === 'string' ? value : undefined;
  if (Array.isArray(reference)) {
    if (!Array.isArray(value)) return undefined;
    if (key === 'pronunciations') return sanitizePronunciations(value);
    return SETTING_ARRAY_ENTRIES[key as ArraySettingKey] === 'string' ? value.filter((e) => typeof e === 'string') : value;
  }
  if (value === null || typeof value !== typeof reference) return undefined;
  const range: readonly [number, number] | undefined = (SETTING_RANGES as Partial<Record<keyof PersistedSettings, readonly [number, number]>>)[key];
  if (range) return (value as number) >= range[0] && (value as number) <= range[1] ? value : undefined;
  const options: object | undefined = (SETTING_OPTIONS as Partial<Record<keyof PersistedSettings, object>>)[key];
  return !options || Object.hasOwn(options, value as string) ? value : undefined;
}

/**
 * A backup may come from anyone and render sites trust the record, so each
 * field a server also holds passes the rule a server's copy passes at parse.
 * Built fresh, so no token or unsent edit rides along.
 */
/** A backup's rooms, plain: their boxes are left behind and sealed again from these. */
function importedRooms(value: unknown): SpaceRoom[] {
  if (!Array.isArray(value)) return [];
  const out: SpaceRoom[] = [];
  for (const entry of value) {
    if (out.length >= MAX_ROOMS) break;
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Partial<SpaceRoom>;
    const id = sanitizeSpaceOrRoomId(e.id);
    if (!id || out.some((r) => r.id === id)) continue;
    out.push({ id, label: clampString(e.label, MAX_DISPLAY_NAME_LEN) || id, icon: clampString(e.icon, MAX_ID_LEN), ...sanitizeRoomPolicy(e) });
  }
  return out;
}

function importedSpace(sp: SpaceInfo): SpaceInfo {
  const ownerId = clampString(sp.ownerId, MAX_ID_LEN);
  return {
    id: sp.id,
    name: clampString(sp.name, MAX_DISPLAY_NAME_LEN) || sp.id,
    rooms: importedRooms(sp.rooms),
    ...(typeof sp.customSignalingUrl === 'string' && !signalingUrlError(sp.customSignalingUrl) ? { customSignalingUrl: sp.customSignalingUrl } : {}),
    ...(typeof sp.joinSecret === 'string' ? { joinSecret: sp.joinSecret } : {}),
    ...(isSpaceKey(sp.spaceKey) ? { spaceKey: sp.spaceKey } : {}),
    ...(ownerId ? { ownerId } : {}),
    ...(sp.bannerDataUrl !== undefined ? { bannerDataUrl: sanitizeBannerDataUrl(sp.bannerDataUrl) } : {}),
    ...(sp.uiAccentColor !== undefined ? { uiAccentColor: sanitizeUiAccentColor(sp.uiAccentColor) } : {}),
    ...(sp.bannedUsers !== undefined ? { bannedUsers: sanitizeBanList(sp.bannedUsers) } : {}),
    ...(sp.locked !== undefined ? { locked: sp.locked === true } : {}),
    ...(sp.sharedFoldersOff !== undefined ? { sharedFoldersOff: sp.sharedFoldersOff === true } : {}),
    ...(sp.spaceChatOff !== undefined ? { spaceChatOff: sp.spaceChatOff === true } : {}),
    ...(sp.fallbackSignalingUrls !== undefined ? { fallbackSignalingUrls: sanitizeSignalingEndpoints(sp.fallbackSignalingUrls) } : {}),
  };
}

/**
 * The settings a backup file carries, or null when it is not one. Validated per
 * key against the schema defaults so one bad entry drops alone rather than
 * rejecting the file (the `normalizeManifestEntry` rule), and re-filtered by the
 * export policy so a hand-edited file can't smuggle in a `userId` or a device
 * id. Tokens are stripped again on the way in: a foreign token is never trusted.
 * The display name, avatar, accents and the two trusted-people lists pass the
 * rules the wire's copies pass, since every reader trusts them unchecked.
 */
export function readSettingsBackup(raw: unknown): Partial<PersistedSettings> | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const envelope = raw as Record<string, unknown>;
  if (envelope.kind !== SETTINGS_BACKUP_KIND && envelope.kind !== IDENTITY_BACKUP_KIND) return null;
  if (typeof envelope.settings !== 'object' || envelope.settings === null) return null;
  const source = envelope.settings as Record<string, unknown>;
  const defaults = defaultSettings();
  const out: Partial<PersistedSettings> = {};
  for (const key of Object.keys(defaults) as (keyof PersistedSettings)[]) {
    if (SETTING_EXPORT_POLICY[key] !== 'export' || !(key in source)) continue;
    const value = sameShape(source[key], defaults[key], key);
    if (value === undefined) continue;
    (out as Record<string, unknown>)[key] = value;
  }
  if (out.displayName !== undefined) {
    // An empty name would reopen onboarding, so it keeps the current one instead.
    const name = clampString(out.displayName, MAX_DISPLAY_NAME_LEN);
    if (name) out.displayName = name;
    else delete out.displayName;
  }
  if (out.avatarDataUrl !== undefined) out.avatarDataUrl = sanitizeAvatarDataUrl(out.avatarDataUrl);
  if (out.accentColor !== undefined) out.accentColor = sanitizeAccentColor(out.accentColor);
  if (out.uiAccentColor !== undefined) out.uiAccentColor = sanitizeAccentColor(out.uiAccentColor);
  if (out.panelLayout) out.panelLayout = sanitizePanelLayout(out.panelLayout);
  if (out.autoAcceptUsers) out.autoAcceptUsers = sanitizePersonList(out.autoAcceptUsers);
  if (out.trustedFolderViewers) out.trustedFolderViewers = sanitizePersonList(out.trustedFolderViewers);
  // The deadline travels only with the status it ends: without it a timed status would never end.
  delete out.customStatusExpiresAt;
  if (out.customStatusText !== undefined || out.customStatusEmoji !== undefined) {
    const expiresAt = typeof source.customStatusExpiresAt === 'number' ? source.customStatusExpiresAt : null;
    if (expiresAt !== null && expiresAt <= Date.now()) {
      delete out.customStatusText;
      delete out.customStatusEmoji;
    } else {
      out.customStatusExpiresAt = expiresAt;
    }
  }
  if (out.spaces) {
    out.spaces = out.spaces
      .filter(
        (sp): sp is SpaceInfo =>
          typeof sp === 'object' && sp !== null && typeof sp.name === 'string' &&
          typeof sp.id === 'string' && sp.id !== '' && sanitizeSpaceOrRoomId(sp.id) === sp.id,
      )
      .map(importedSpace);
  }
  return out;
}

/**
 * Union by id, the first record of an id winning, so the LOCAL one wins on overlap: it is fresher and holds
 * this machine's identityToken, which a backup never carries. Replacing it
 * would re-mint a token, present it against the server's existing binding, and
 * deny the user their own Space until that server restarts.
 */
export function mergeImportedSpaces(local: SpaceInfo[], imported: SpaceInfo[]): SpaceInfo[] {
  const known = new Set(local.map((sp) => sp.id));
  const fresh: SpaceInfo[] = [];
  for (const sp of imported) {
    if (known.has(sp.id)) continue;
    known.add(sp.id);
    fresh.push(sp);
  }
  return [...local, ...stripIdentity(fresh)];
}
