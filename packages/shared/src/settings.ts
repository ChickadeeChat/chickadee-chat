import type { BannedUser, Room } from './protocol';
import type { SpaceLedger } from './ledger';
import {
  MAX_DISPLAY_NAME_LEN,
  MAX_ID_LEN,
  clampName,
  clampString,
  isSpaceKey,
  sanitizeAccentColor,
  sanitizeAvatarDataUrl,
  sanitizePersonList,
  sanitizeBannerDataUrl,
  sanitizeSpaceOrRoomId,
  sanitizeUiAccentColor,
} from './sanitize';
import { sanitizePronunciations, type PronunciationItem } from './pronunciationSanitize';
import { MAX_ROOMS, sanitizeBanList, sanitizeRoomPolicy, sanitizeSignalingEndpoints, sanitizeSpaceNote } from './spaceSanitize';
import { sanitizePlayingGames, type PlayingGame, type PresenceStatus } from './statusSanitize';
import { isIdentityKey, sanitizeMovedMarks, sanitizeOwnerChain, type MovedMark, type OwnerLink } from './identity';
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
export type SpaceOwnerField = 'name' | 'bannerDataUrl' | 'uiAccentColor' | 'note';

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
  /** This PC's in-app server hosts the Space: we dial it over loopback and codes carry this PC's addresses. Never set with `customSignalingUrl`, never exported. */
  hosted?: true;
  /** This PC offers to back the Space up, which its owner hosts on a PC. This PC's own, so never exported. */
  backupHost?: true;
  joinSecret?: string;
  /**
   * Seals this Space's chat lines and rides the invite code (`<id>#<key>`). Unlike
   * `joinSecret` it never reaches a server, and an export keeps it so a restored
   * Space still decrypts. undefined = not yet held: the owner's first Copy Code mints it.
   */
  spaceKey?: string;
  /**
   * Owner fields edited while this Space was not the live one, so they never
   * reached the server; the values are in their own fields. The next fresh-join
   * `welcome` pushes them and clears this, or drops them and takes the
   * server's values, if the server no longer says we own the Space. Persisted
   * because editing a Space you are not in and then quitting is the ordinary
   * sequence; in memory the edit would revert on the next launch.
   */
  pending?: SpaceOwnerField[];
  /** The server's room-list revision as last heard, which an edit is sent as built on; meaningless off that server, so never exported. */
  roomsRev?: number;
  /** null/undefined = unclaimed: nobody has claimed it, or its server-side record was lost across a restart. */
  ownerId?: string | null;
  /**
   * The hand-overs that led to `ownerId` (the newest MAX_OWNER_CHAIN), its last link naming it; absent at generation 0.
   * A server's owner is followed only along these, so one with no record of the Space cannot pass anyone off as its owner.
   */
  ownerChain?: OwnerLink[];
  /** WebP/JPEG, authored for the sidebar's widest resizable state. */
  bannerDataUrl?: string | null;
  /** Custom UI accent color for the Space (#rrggbb). null/undefined = default (Deep Amber). */
  uiAccentColor?: string | null;
  /** The owner's pinned note, plain text with line breaks. null/undefined = none. */
  note?: string | null;
  /** The note as this PC last opened it; differing from `note` marks the note updated. Import drops it. */
  noteSeen?: string;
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
  /** The newest owner-signed ledger this member verified, carried to any server holding an older one; Import never copies it. */
  ledger?: SpaceLedger;
}

/** `system` follows the OS light/dark app mode, so it never resolves to `void` (true black for OLED). */
export type ThemeName = 'light' | 'dark' | 'void' | 'system';
export type PaintedTheme = Exclude<ThemeName, 'system'>;
export const paintedTheme = (theme: ThemeName, systemDark: boolean): PaintedTheme =>
  theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

/** Moves both radii together, so `--r-2 = --r-1 + --inset` holds in every style. */
export type CornerStyle = 'square' | 'sharp' | 'default' | 'round';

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
  /** The identity's public key, raw Ed25519 in base64url; generated once in main with `identitySeed`. */
  userId: string;
  /** The identity's private key (the Ed25519 JWK `d`), which signs every join and published whisper key. */
  identitySeed: string;
  displayName: string;
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  /** The Spaces this client moved away from, newest first, each with its owner's signed mark, re-seeded on every join so a server that missed the move refuses them. */
  movedFromSpaces: MovedMark[];
  /** The in-app server's port, saved because invite codes and the router mapping name it; 0 = not chosen yet (the first start scans for one). */
  hostPort: number;
  /** Whether hosting asks the router to forward its port, so friends outside the LAN can join. */
  hostPortMapping: boolean;
  /** An optional name or fixed address that reaches this PC, such as a dynamic DNS name, put first in invite codes in place of the detected public address. */
  hostAddress: string;
  /** The in-app server's TLS certificate, minted by main with the identity and carried by Move to another PC's file. */
  hostTls: HostTls;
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
  /** Desktop toast, with Unmute, when you talk into a muted mic while unfocused. Off by default. */
  notifyMutedTalk: boolean;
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
  /** Share what I'm playing. Off, nothing is scanned and the native module is never loaded. */
  playingStatus: boolean;
  /** Its sources, read only while it is on. */
  playingAddedGames: boolean;
  playingSharedWindow: boolean;
  playingAutoDetect: boolean;
  playingGames: PlayingGame[];
  /** Exe file names, lowercased, that automatic detection never names. */
  notGames: string[];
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
  mutedTalkWarning: boolean;

  cameraResolution: string;
  cameraFramerate: string;
  screenResolution: string;
  screenFramerate: string;
  /** Our own views of our camera only; what peers receive is never mirrored. */
  mirrorCamera: boolean;
  /** Opens the stage's own window when someone else takes the stage; it never starts watching. */
  stagePopOut: boolean;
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
   * Every window that opens does so minimized to the taskbar, MINIMIZED, never
   * hidden: the Tray is created lazily on the renderer's first set-tray-icon, so a
   * window hidden that early would have nothing to come back from.
   */
  startMinimized: boolean;
  closeBehavior: 'quit' | 'tray';
  /** Read by main: a background launch opens no window, and closing the window leaves only hosting running. */
  hostOnly: boolean;
  alwaysOnTop: boolean;
  weakLinkWarnings: boolean;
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
  /** The stage window's last normal rect, clamped onto a live display before use like `windowBounds`. */
  stageWindowBounds: WindowRect | null;
  theme: ThemeName;
  cornerStyle: CornerStyle;
  /** 'system' is Windows' Segoe UI in place of the bundled Outfit. */
  uiFont: 'outfit' | 'system';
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
  /** Spacing only: 'dense' tightens the gap before a sender's run and the message line height. */
  chatDensity: 'comfortable' | 'dense';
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
  /** Spacing only: 'dense' shortens the room and user rows. */
  sidebarDensity: 'comfortable' | 'dense';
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

/**
 * Whether "Reset to defaults" touches a key, which is what a reset is for with a preference. `preserve` is for what
 * it must not destroy: identity (regenerating `userId` would forfeit ownership and re-open bans), the user's Spaces and
 * how to reach them (an invite code can't be re-derived from nothing), authored content, per-person and per-thread
 * choices (a reset must not silently un-mute anyone the user deliberately muted), and window geometry, which has its
 * own "Reset layout & sizes" control rather than being reset from two places.
 */
export type SettingResetPolicy = 'reset' | 'preserve';

/**
 * Whether a key travels in a settings backup, which is not reset's question: `peerVolumes` is preserve-on-reset and
 * should export, `userId` is preserve-on-reset and must never. `skip` is identity (`userId`, `identitySeed`), anything
 * bound to THIS machine (device ids, window geometry, the download folder), transient view state, and per-connection
 * ordering hints. Only Move to another PC's file carries the identity.
 */
export type SettingExportPolicy = 'export' | 'skip';

/**
 * What a problem report's settings snapshot carries of a key, which is not a backup's question: `hardwareAcceleration`
 * stays out of an export, yet it explains a GPU crash. `count` is for anything naming other users or holding authored
 * content (the report holds only how many); `omit` is identity, paths, and machine or session state; a function
 * reports a summary of the value.
 */
export type SettingReportPolicy = 'include' | 'count' | 'omit';

const summarizeSpaces = (spaces: SpaceInfo[]) => ({
  count: spaces.length,
  customServer: spaces.filter((sp) => sp.customSignalingUrl).length,
  withFallbacks: spaces.filter((sp) => sp.fallbackSignalingUrls?.some(Boolean)).length,
  hosted: spaces.filter((sp) => sp.hosted).length,
});

const KITTEN_STOCK_OPTIONS: Record<KittenStockVoice, true> = { Bella: true, Luna: true, Rosie: true, Kiki: true, Jasper: true, Bruno: true, Hugo: true, Leo: true };

const PANEL_WIDTH_RANGE = [PANEL_MIN_WIDTH_PER_TEXT_PX * CHAT_FONT_SIZES[0], PANEL_MAX_WIDTH] as const;

/** A setting whose type is a union of string literals. */
type OptionSettingKey = {
  [K in keyof PersistedSettings]: PersistedSettings[K] extends string ? (string extends PersistedSettings[K] ? never : K) : never;
}[keyof PersistedSettings];

/** A setting typed as a plain number. */
type NumberSettingKey = {
  [K in keyof PersistedSettings]: PersistedSettings[K] extends number ? K : never;
}[keyof PersistedSettings];

/** A setting typed as a list. */
type ArraySettingKey = {
  [K in keyof PersistedSettings]-?: PersistedSettings[K] extends readonly unknown[] ? K : never;
}[keyof PersistedSettings];

type SettingRow<K extends keyof PersistedSettings> = {
  default: PersistedSettings[K];
  reset: SettingResetPolicy;
  export: SettingExportPolicy;
  report: SettingReportPolicy | ((value: PersistedSettings[K]) => unknown);
} & (K extends OptionSettingKey
  ? {
      /**
       * Every value it may hold, exact, so neither a value added nor one removed can compile undecided. Load and
       * Import read anything else as the default, so a removed option needs no fallback in its readers.
       */
      options: Record<PersistedSettings[K], true>;
    }
  : unknown) &
  (K extends NumberSettingKey
    ? {
        /** The inclusive [min, max] its control can reach. Load and Import read a number outside them as the default, as they read an unknown option. */
        range: readonly [min: number, max: number];
      }
    : unknown) &
  (K extends ArraySettingKey
    ? {
        /**
         * What its entries must be: `'string'` keeps only a string list's strings; a function is that list's sanitizer,
         * which Load, every Save and Import all run, since every reader trusts the stored list. `'positional'` marks the
         * soundboard lists, normalized per slot at read, because dropping a bad slot would shift every later binding
         * onto another clip.
         */
        entries: PersistedSettings[K] extends readonly string[]
          ? 'string' | 'positional'
          : 'positional' | ((entries: unknown[]) => PersistedSettings[K]);
      }
    : unknown);

/**
 * Every setting's default and its answer to each question asked of it, one row per key. A key with no row, or a row
 * missing an answer, fails the build, so every answer is spelled out rather than defaulted: a list kept by hand silently
 * skips keys, because a missing line looks like every other missing line.
 */
const SETTINGS: { [K in keyof PersistedSettings]-?: SettingRow<K> } = {
  userId: { default: '', reset: 'preserve', export: 'skip', report: 'omit' },
  identitySeed: { default: '', reset: 'preserve', export: 'skip', report: 'omit' },
  displayName: { default: '', reset: 'preserve', export: 'export', report: 'omit' },
  spaces: { default: [], reset: 'preserve', export: 'export', report: summarizeSpaces, entries: wellFormedSpaces },
  movedFromSpaces: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: sanitizeMovedMarks },
  activeSpaceId: { default: null, reset: 'preserve', export: 'skip', report: 'omit' },
  hostPort: { default: 0, reset: 'preserve', export: 'skip', report: 'include', range: [0, 65_535] },
  hostPortMapping: { default: true, reset: 'reset', export: 'export', report: 'include' },
  hostAddress: { default: '', reset: 'reset', export: 'skip', report: 'omit' },
  hostTls: { default: { cert: '', key: '', fp: '' }, reset: 'preserve', export: 'skip', report: 'omit' },
  chatVisible: { default: false, reset: 'reset', export: 'skip', report: 'omit' },
  noiseSuppression: {
    default: 'standard', reset: 'reset', export: 'export', report: 'include',
    options: { off: true, standard: true, strong: true },
  },
  echoCancellation: { default: true, reset: 'reset', export: 'export', report: 'include' },
  autoGainControl: { default: true, reset: 'reset', export: 'export', report: 'include' },
  normalizeVoices: { default: true, reset: 'reset', export: 'export', report: 'include' },
  peerVolumes: { default: {}, reset: 'preserve', export: 'export', report: 'count' },
  peerScreenVolumes: { default: {}, reset: 'preserve', export: 'export', report: 'count' },
  inputMode: { default: 'voice', reset: 'reset', export: 'export', report: 'include', options: { voice: true, ptt: true } },
  vadThreshold: { default: 0.0316, reset: 'reset', export: 'export', report: 'include', range: [0, 1] },
  vadReleaseMs: { default: 1000, reset: 'reset', export: 'export', report: 'include', range: [100, 3000] },
  inputDeviceId: { default: '', reset: 'reset', export: 'skip', report: 'omit' },
  outputDeviceId: { default: '', reset: 'reset', export: 'skip', report: 'omit' },
  cameraDeviceId: { default: '', reset: 'reset', export: 'skip', report: 'omit' },
  pushToTalkKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  pttMode: { default: 'hold', reset: 'reset', export: 'export', report: 'include', options: { hold: true, toggle: true } },
  pttReleaseMs: { default: 300, reset: 'reset', export: 'export', report: 'include', range: [0, 1000] },
  sfxEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxVolume: { default: 0.25, reset: 'reset', export: 'export', report: 'include', range: [0, 1] },
  sfxSet: {
    default: 'aurora', reset: 'reset', export: 'export', report: 'include',
    options: { aurora: true, arcade: true, kalimba: true },
  },
  sfxJoinLeaveEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxLeaveEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxSpaceJoinEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxSpaceLeaveEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxMuteEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxMuteOtherEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxTransmitEnabled: { default: false, reset: 'reset', export: 'export', report: 'include' },
  sfxChatEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxMentionEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxDeafenEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxModerationEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxSpotlightEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxScreenShareEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxTransferEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxSharedFolderEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxWatchEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxCameraEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxPeerCameraEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  sfxConnectionEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  taskbarBadge: { default: 'all', reset: 'reset', export: 'export', report: 'include', options: { all: true, pings: true, off: true } },
  presenceTtsEnabled: { default: false, reset: 'reset', export: 'export', report: 'include' },
  presencePulseEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  presenceNotifyEnabled: { default: false, reset: 'reset', export: 'export', report: 'include' },
  notifyMentions: { default: true, reset: 'reset', export: 'export', report: 'include' },
  notifyWhispers: { default: true, reset: 'reset', export: 'export', report: 'include' },
  notifyTransfers: { default: true, reset: 'reset', export: 'export', report: 'include' },
  notifyMutedTalk: { default: false, reset: 'reset', export: 'export', report: 'include' },
  status: { default: 'online', reset: 'reset', export: 'skip', report: 'omit', options: { online: true, away: true, dnd: true } },
  customStatusEmoji: { default: '', reset: 'preserve', export: 'export', report: 'omit' },
  customStatusText: { default: '', reset: 'preserve', export: 'export', report: 'omit' },
  customStatusExpiresAt: { default: null, reset: 'preserve', export: 'export', report: 'omit' },
  autoAwayMinutes: { default: 10, reset: 'reset', export: 'export', report: 'include', range: [0, 60] },
  playingStatus: { default: false, reset: 'reset', export: 'export', report: 'include' },
  playingAddedGames: { default: true, reset: 'reset', export: 'export', report: 'include' },
  playingSharedWindow: { default: true, reset: 'reset', export: 'export', report: 'include' },
  playingAutoDetect: { default: false, reset: 'reset', export: 'export', report: 'include' },
  // Matched on the exe's file name, so a list restored on another PC still finds its games.
  playingGames: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: sanitizePlayingGames },
  notGames: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: 'string' },
  micVolume: { default: 1.0, reset: 'reset', export: 'export', report: 'include', range: [0, 2] },
  outputVolume: { default: 1.0, reset: 'reset', export: 'export', report: 'include', range: [0, 2] },
  muteKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  muteMode: { default: 'toggle', reset: 'reset', export: 'export', report: 'include', options: { hold: true, toggle: true } },
  startMuted: { default: false, reset: 'reset', export: 'export', report: 'include' },
  startDeafened: { default: false, reset: 'reset', export: 'export', report: 'include' },
  mutedTalkWarning: { default: true, reset: 'reset', export: 'export', report: 'include' },
  cameraResolution: { default: '720p', reset: 'reset', export: 'export', report: 'include' },
  cameraFramerate: { default: '30', reset: 'reset', export: 'export', report: 'include' },
  mirrorCamera: { default: true, reset: 'reset', export: 'export', report: 'include' },
  stagePopOut: { default: false, reset: 'reset', export: 'export', report: 'include' },
  screenResolution: { default: '1080p', reset: 'reset', export: 'export', report: 'include' },
  screenFramerate: { default: '30', reset: 'reset', export: 'export', report: 'include' },
  screenShareAudio: { default: true, reset: 'reset', export: 'export', report: 'include' },
  videoQuality: {
    default: 'high', reset: 'reset', export: 'export', report: 'include',
    options: { max: true, high: true, balanced: true, saver: true },
  },
  audioQuality: {
    default: 'high', reset: 'reset', export: 'export', report: 'include',
    options: { high: true, balanced: true, saver: true },
  },
  uploadBudgetMbps: { default: 20, reset: 'reset', export: 'export', report: 'include', range: [0, 100] },
  uiScale: { default: 1.0, reset: 'reset', export: 'export', report: 'include', range: [0.8, 1.5] },
  launchOnStartup: { default: false, reset: 'reset', export: 'export', report: 'include' },
  startMinimized: { default: false, reset: 'reset', export: 'export', report: 'include' },
  hostOnly: { default: false, reset: 'reset', export: 'skip', report: 'include' },
  closeBehavior: { default: 'quit', reset: 'reset', export: 'export', report: 'include', options: { quit: true, tray: true } },
  alwaysOnTop: { default: false, reset: 'reset', export: 'export', report: 'include' },
  weakLinkWarnings: { default: true, reset: 'reset', export: 'export', report: 'include' },
  // Backups skip it: a GPU driver problem belongs to one machine.
  hardwareAcceleration: { default: true, reset: 'reset', export: 'skip', report: 'include' },
  rememberWindowBounds: { default: true, reset: 'reset', export: 'export', report: 'include' },
  windowBounds: { default: null, reset: 'preserve', export: 'skip', report: 'omit' },
  windowMaximized: { default: false, reset: 'preserve', export: 'skip', report: 'omit' },
  windowLayouts: { default: {}, reset: 'preserve', export: 'skip', report: 'omit' },
  stageWindowBounds: { default: null, reset: 'preserve', export: 'skip', report: 'omit' },
  theme: { default: 'dark', reset: 'reset', export: 'export', report: 'include', options: { light: true, dark: true, void: true, system: true } },
  cornerStyle: { default: 'default', reset: 'reset', export: 'export', report: 'include', options: { square: true, sharp: true, default: true, round: true } },
  uiFont: { default: 'outfit', reset: 'reset', export: 'export', report: 'include', options: { outfit: true, system: true } },
  motionPreference: {
    default: 'system', reset: 'reset', export: 'export', report: 'include',
    options: { system: true, full: true, reduced: true },
  },
  timeFormat: {
    default: 'system', reset: 'reset', export: 'export', report: 'include',
    options: { system: true, '12h': true, '24h': true },
  },
  chatEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  chatFontSize: {
    default: 14, reset: 'reset', export: 'export', report: 'include',
    range: [CHAT_FONT_SIZES[0], CHAT_FONT_SIZES[CHAT_FONT_SIZES.length - 1]],
  },
  chatPanelWidth: { default: PANEL_DEFAULT_WIDTH, reset: 'reset', export: 'export', report: 'include', range: PANEL_WIDTH_RANGE },
  chatShowAvatars: { default: true, reset: 'reset', export: 'export', report: 'include' },
  chatDensity: { default: 'comfortable', reset: 'reset', export: 'export', report: 'include', options: { comfortable: true, dense: true } },
  chatImageDownload: {
    default: 'auto', reset: 'reset', export: 'export', report: 'include',
    options: { auto: true, manual: true, off: true },
  },
  chatHistoryPersist: { default: true, reset: 'reset', export: 'export', report: 'include' },
  whisperHistoryPersist: { default: true, reset: 'reset', export: 'export', report: 'include' },
  whispersEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  whisperPreviews: { default: true, reset: 'reset', export: 'export', report: 'include' },
  spaceChatInCall: { default: 'mentions', reset: 'reset', export: 'export', report: 'include', options: { mentions: true, all: true } },
  // Backups skip it: keyed to thread logs, which never leave this machine.
  whisperThreadPrefs: { default: {}, reset: 'preserve', export: 'skip', report: 'omit' },
  chatSpellCheck: { default: false, reset: 'reset', export: 'export', report: 'include' },
  sidebarWidthScale: { default: 1.0, reset: 'reset', export: 'export', report: 'include', range: [1, SIDEBAR_MAX_SCALE] },
  sidebarMini: { default: false, reset: 'reset', export: 'export', report: 'include' },
  chatTts: { default: 'off', reset: 'reset', export: 'export', report: 'include', options: { off: true, mentions: true, all: true } },
  chatTtsSpeakName: { default: true, reset: 'reset', export: 'export', report: 'include' },
  chatTtsSpeakOwnMessages: { default: true, reset: 'reset', export: 'export', report: 'include' },
  chatTtsSpeakWhenFocused: { default: true, reset: 'reset', export: 'export', report: 'include' },
  voicePreference: { default: '', reset: 'reset', export: 'export', report: 'include', options: { '': true, female: true, male: true } },
  chatTtsVoice: {
    default: '', reset: 'reset', export: 'export', report: 'include',
    options: { '': true, female: true, male: true, Rose: true, Lilly: true, Julian: true, Milo: true, Custom: true },
  },
  ttsVolume: { default: 1, reset: 'reset', export: 'export', report: 'include', range: [0, 1] },
  ttsRate: { default: 1, reset: 'reset', export: 'export', report: 'include', range: [0.5, 2] },
  speakForMe: { default: false, reset: 'reset', export: 'export', report: 'include' },
  speakForMeVoice: {
    default: 'Julian', reset: 'reset', export: 'export', report: 'include',
    options: { Rose: true, Lilly: true, Julian: true, Milo: true, Custom: true },
  },
  customVoiceA: { default: 'Leo', reset: 'reset', export: 'export', report: 'include', options: KITTEN_STOCK_OPTIONS },
  customVoiceB: { default: 'Bruno', reset: 'reset', export: 'export', report: 'include', options: KITTEN_STOCK_OPTIONS },
  customVoiceBlend: { default: 0.5, reset: 'reset', export: 'export', report: 'include', range: [0, 1] },
  speakForMeRate: { default: 1, reset: 'reset', export: 'export', report: 'include', range: [0.8, 1.3] },
  speakForMeOnlyMuted: { default: false, reset: 'reset', export: 'export', report: 'include' },
  speakForMeHearSelf: { default: true, reset: 'reset', export: 'export', report: 'include' },
  avatarDataUrl: { default: null, reset: 'preserve', export: 'export', report: 'omit' },
  accentColor: { default: '', reset: 'preserve', export: 'export', report: 'include' },
  uiAccentColor: { default: '', reset: 'reset', export: 'export', report: 'include' },
  useSpaceUiAccentColor: { default: true, reset: 'reset', export: 'export', report: 'include' },
  defaultVideoAction: { default: 'screen', reset: 'reset', export: 'export', report: 'include', options: { camera: true, screen: true } },
  deafenKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  deafenMode: { default: 'toggle', reset: 'reset', export: 'export', report: 'include', options: { hold: true, toggle: true } },
  cameraKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  screenShareKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  watchStageKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  chatPanelKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  soundboardPanelKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  soundboardStopKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  soundboardMuteKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  ttsToggleKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  ttsStopKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  speakForMeKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  leaveRoomKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  compactModeKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  dndKey: { default: '', reset: 'reset', export: 'export', report: 'include' },
  midiEnabled: { default: false, reset: 'reset', export: 'export', report: 'include' },
  keybindMidiNotes: { default: {}, reset: 'reset', export: 'export', report: 'include' },
  compactMode: { default: false, reset: 'reset', export: 'skip', report: 'omit' },
  roomsSectionCollapsed: { default: false, reset: 'reset', export: 'skip', report: 'omit' },
  hideSpaceBanner: { default: false, reset: 'reset', export: 'export', report: 'include' },
  alwaysShowSharedFolderButton: { default: true, reset: 'reset', export: 'export', report: 'include' },
  customEmojis: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: 'string' },
  pronunciations: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: sanitizePronunciations },
  quickReactions: { default: [...DEFAULT_QUICK_REACTIONS], reset: 'reset', export: 'export', report: 'include', entries: 'string' },
  sharedEmojis: {
    default: 'off', reset: 'reset', export: 'export', report: 'include',
    options: { off: true, customEmojis: true, quickReactions: true },
  },
  reactionsEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  reactionsButtonEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  autoAcceptEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  autoAcceptUsers: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: sanitizePersonList },
  downloadDirectory: { default: '', reset: 'reset', export: 'skip', report: 'omit' },
  incomingFiles: {
    default: 'everyone', reset: 'reset', export: 'export', report: 'include',
    options: { everyone: true, trusted: true, nobody: true },
  },
  uploadLimitMbps: { default: 5, reset: 'reset', export: 'export', report: 'include', range: [0, 50] },
  downloadLimitMbps: { default: 25, reset: 'reset', export: 'export', report: 'include', range: [0, 100] },
  transferLimitScope: { default: 'room', reset: 'reset', export: 'export', report: 'include', options: { room: true, always: true } },
  askWhereToSave: { default: false, reset: 'reset', export: 'export', report: 'include' },
  // Resetting stops sharing: the safe direction, and a fresh pick is one click. A restored backup must never
  // expose a folder on a new machine: sharing is switched on, pointed and scoped there deliberately.
  sharedFolderEnabled: { default: false, reset: 'reset', export: 'skip', report: 'omit' },
  sharedFolderPath: { default: '', reset: 'reset', export: 'skip', report: 'omit' },
  sharedFolderIncludeHidden: { default: false, reset: 'reset', export: 'export', report: 'include' },
  sharedFolderSpaces: { default: {}, reset: 'reset', export: 'skip', report: 'omit' },
  trustedFolderViewers: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: sanitizePersonList },
  notifySharedFolder: { default: false, reset: 'reset', export: 'export', report: 'include' },
  soundboardEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardVolume: { default: 0.5, reset: 'reset', export: 'export', report: 'include', range: [0, 1] },
  soundboardMuted: { default: false, reset: 'reset', export: 'export', report: 'include' },
  soundboardButtonEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardPanelVisible: { default: false, reset: 'reset', export: 'skip', report: 'omit' },
  soundboardPanelWidth: { default: PANEL_DEFAULT_WIDTH, reset: 'reset', export: 'export', report: 'include', range: PANEL_WIDTH_RANGE },
  panelLayout: { default: DEFAULT_PANEL_LAYOUT, reset: 'reset', export: 'export', report: 'include', entries: sanitizePanelLayout },
  sidebarSide: { default: 'left', reset: 'reset', export: 'export', report: 'include', options: { left: true, right: true } },
  sidebarDensity: { default: 'comfortable', reset: 'reset', export: 'export', report: 'include', options: { comfortable: true, dense: true } },
  controlBarSide: { default: 'bottom', reset: 'reset', export: 'export', report: 'include', options: { bottom: true, top: true } },
  showOwnTile: { default: true, reset: 'reset', export: 'export', report: 'include' },
  showNonVideoTiles: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardPresetsEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardCustomEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardShowPeerSounds: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardHiddenSections: { default: [], reset: 'reset', export: 'skip', report: 'omit', entries: 'string' },
  soundboardMutedUsers: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: 'string' },
  chatTtsMutedUsers: { default: [], reset: 'preserve', export: 'export', report: 'count', entries: 'string' },
  soundboardShowPeerColors: { default: false, reset: 'reset', export: 'export', report: 'include' },
  soundboardShowPeerIcons: { default: false, reset: 'reset', export: 'export', report: 'include' },
  soundboardShowPeerLabels: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardIconsEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardLabelsEnabled: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardKeybindDisplay: {
    default: 'off', reset: 'reset', export: 'export', report: 'include',
    options: { off: true, icon: true, label: true },
  },
  soundboardColorSource: { default: 'clip', reset: 'reset', export: 'export', report: 'include', options: { clip: true, position: true } },
  soundboardHotkeys: { default: [], reset: 'reset', export: 'export', report: 'include', entries: 'positional' },
  soundboardMidiNotes: { default: [], reset: 'reset', export: 'export', report: 'include', entries: 'positional' },
  soundboardGroupHotkeys: { default: {}, reset: 'reset', export: 'export', report: 'count' },
  soundboardGroupMidiNotes: { default: {}, reset: 'reset', export: 'export', report: 'count' },
  soundboardPositionColors: { default: [], reset: 'reset', export: 'export', report: 'include', entries: 'positional' },
  soundboardHotkeysGlobal: { default: true, reset: 'reset', export: 'export', report: 'include' },
  soundboardCollapsedGroups: { default: [], reset: 'reset', export: 'skip', report: 'omit', entries: 'string' },
  pronunciationsUngroupedCollapsed: { default: false, reset: 'reset', export: 'skip', report: 'omit' },
};

interface AnySettingRow {
  default: unknown;
  reset: SettingResetPolicy;
  export: SettingExportPolicy;
  report: unknown;
  options?: object;
  range?: readonly [number, number];
  entries?: string;
}

const settingRows = Object.entries(SETTINGS) as [keyof PersistedSettings, AnySettingRow][];

/** One column of the table; a column only some settings have lists only those. */
const settingColumn = <T>(column: keyof AnySettingRow): T =>
  Object.fromEntries(settingRows.flatMap(([key, row]) => (column in row ? [[key, row[column]]] : []))) as T;

export function defaultSettings(): PersistedSettings {
  // Fresh per call: a caller may keep and edit what it gets, and the table must stay as declared.
  return Object.fromEntries(
    settingRows.map(([key, { default: value }]) => [key, Array.isArray(value) ? [...value] : value && typeof value === 'object' ? { ...value } : value]),
  ) as unknown as PersistedSettings;
}

export const SETTING_RESET_POLICY = settingColumn<Record<keyof PersistedSettings, SettingResetPolicy>>('reset');

export const SETTING_EXPORT_POLICY = settingColumn<Record<keyof PersistedSettings, SettingExportPolicy>>('export');

export const SETTING_REPORT_POLICY = settingColumn<{
  [K in keyof PersistedSettings]: SettingReportPolicy | ((value: PersistedSettings[K]) => unknown);
}>('report');

export const SETTING_OPTIONS = settingColumn<{ [K in OptionSettingKey]: Record<PersistedSettings[K], true> }>('options');

export const SETTING_RANGES = settingColumn<{ [K in NumberSettingKey]: readonly [min: number, max: number] }>('range');

export const SETTING_ARRAY_ENTRIES = settingColumn<{
  [K in ArraySettingKey]: PersistedSettings[K] extends readonly string[]
    ? 'string' | 'positional'
    : 'positional' | ((entries: unknown[]) => PersistedSettings[K]);
}>('entries');

/** The patch a "Reset to defaults" applies: every `reset` key at its default. */
export function resetSettingsPatch(): Partial<PersistedSettings> {
  const defaults = defaultSettings();
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(defaults) as (keyof PersistedSettings)[]) {
    if (SETTING_RESET_POLICY[key] === 'reset') patch[key] = defaults[key];
  }
  return patch as Partial<PersistedSettings>;
}

export const SETTINGS_BACKUP_KIND = 'chickadee-settings-backup';
/** The backup format this build writes; a file claiming a later one is refused rather than read as this one. */
export const BACKUP_VERSION = 1;
/** A backup that also carries its identity: Move to another PC's file. */
export const IDENTITY_BACKUP_KIND = 'chickadee-identity';

/** The in-app server's certificate and key (PEM) and the certificate's SHA-256 in base64url, which every hosted address carries as `?fp=`. */
export interface HostTls {
  cert: string;
  key: string;
  fp: string;
}

/** Who this PC is: its identity key pair, whose public half is its userId, and the certificate its hosted Spaces' addresses name. */
export interface IdentityBackup {
  userId: string;
  key: string;
  hostTls?: HostTls;
}

export interface SettingsBackup {
  kind: typeof SETTINGS_BACKUP_KIND | typeof IDENTITY_BACKUP_KIND;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  settings: Partial<PersistedSettings>;
  /** Only in an IDENTITY_BACKUP_KIND file. */
  identity?: IdentityBackup;
}

/** `pending` and `roomsRev` belong to one server (a restored `pending` would push a months-old edit to everyone on the next join), `hosted` and `backupHost` to this PC (a backup opened elsewhere must not start a server there). */
function stripLocalState(spaces: SpaceInfo[]): SpaceInfo[] {
  return spaces.map(({ pending: _pending, roomsRev: _roomsRev, hosted: _hosted, backupHost: _backupHost, ...rest }) => rest);
}

/** The exportable subset of `s`, `pending`, `roomsRev`, `hosted` and `backupHost` stripped from every Space. */
export function exportableSettings(s: PersistedSettings): Partial<PersistedSettings> {
  const out: Partial<PersistedSettings> = {};
  for (const key of Object.keys(s) as (keyof PersistedSettings)[]) {
    if (SETTING_EXPORT_POLICY[key] === 'export') (out as Record<string, unknown>)[key] = s[key];
  }
  if (out.spaces) out.spaces = stripLocalState(out.spaces);
  return out;
}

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
    s.identitySeed,
    s.hostTls?.key,
    // Its base64 lines too: a logged object escapes the PEM's newlines, so the whole key never matches.
    ...(s.hostTls?.key.match(/[A-Za-z0-9+/=]{16,}/g) ?? []),
    s.hostTls?.fp,
    s.displayName,
    s.customStatusText,
  ];
  for (const sp of s.spaces) {
    secrets.push(sp.id, sp.name, sp.spaceKey, sp.joinSecret, sp.customSignalingUrl, ...(sp.fallbackSignalingUrls ?? []));
  }
  return secrets.filter((v): v is string => typeof v === 'string' && v !== '');
}

export function buildSettingsBackup(s: PersistedSettings, now: Date = new Date()): SettingsBackup {
  return { kind: SETTINGS_BACKUP_KIND, version: BACKUP_VERSION, exportedAt: now.toISOString(), settings: exportableSettings(s) };
}

/** The backup plus the identity that `exportableSettings` strips, so another PC can be this one. */
export function buildIdentityBackup(s: PersistedSettings, now: Date = new Date()): SettingsBackup {
  return {
    ...buildSettingsBackup(s, now),
    kind: IDENTITY_BACKUP_KIND,
    identity: { userId: s.userId, key: s.identitySeed, ...(s.hostTls?.cert ? { hostTls: s.hostTls } : {}) },
  };
}

/** The identity a move file carries, or null for any other file. Only its shape is checked here; Import checks the pair signs. */
/**
 * A file from a format this build does not know, which read as this one would keep the keys it knows and drop the rest
 * without a word, or adopt whatever a later identity holds. A file with no version predates the field.
 */
export function isNewerBackup(raw: unknown): boolean {
  const version = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>).version : undefined;
  return version !== undefined && !(Number.isInteger(version) && (version as number) >= 1 && (version as number) <= BACKUP_VERSION);
}

export function readIdentityBackup(raw: unknown): IdentityBackup | null {
  if (typeof raw !== 'object' || raw === null || isNewerBackup(raw)) return null;
  const { kind, identity } = raw as Record<string, unknown>;
  if (kind !== IDENTITY_BACKUP_KIND || typeof identity !== 'object' || identity === null) return null;
  const { userId, key, hostTls } = identity as Record<string, unknown>;
  if (!isIdentityKey(userId) || !isIdentityKey(key)) return null;
  const tls = (hostTls && typeof hostTls === 'object' ? hostTls : {}) as Record<string, unknown>;
  const carried = [tls.cert, tls.key, tls.fp].every((v) => typeof v === 'string' && v !== '');
  return { userId, key, ...(carried ? { hostTls: { cert: tls.cert as string, key: tls.key as string, fp: tls.fp as string } } : {}) };
}

/**
 * The value to store under `key`, or undefined when it may not be stored: the type of its schema default
 * `reference` (a null default allows null or a string) and, for a union setting, one of its `SETTING_OPTIONS`;
 * for a numeric one, within its `SETTING_RANGES`; for a list, what its `SETTING_ARRAY_ENTRIES` row keeps: its sanitizer's
 * result, only the strings of a `'string'` list, or a `'positional'` list whole.
 */
export function sameShape(value: unknown, reference: unknown, key: keyof PersistedSettings): unknown {
  if (reference === null) return value === null || typeof value === 'string' ? value : undefined;
  if (Array.isArray(reference)) {
    if (!Array.isArray(value)) return undefined;
    const entries = SETTING_ARRAY_ENTRIES[key as ArraySettingKey] as 'string' | 'positional' | ((entries: unknown[]) => unknown);
    if (typeof entries === 'function') return entries(value);
    return entries === 'string' ? value.filter((e) => typeof e === 'string') : value;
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
    out.push({ id, label: clampName(e.label, MAX_DISPLAY_NAME_LEN) || id, icon: clampString(e.icon, MAX_ID_LEN), ...sanitizeRoomPolicy(e) });
  }
  return out;
}

/** A chain only when it leads to `ownerId`, which every reader assumes. */
function ownerChainOf(ownerId: string, value: unknown): { ownerChain?: OwnerLink[] } {
  const chain = sanitizeOwnerChain(value);
  return chain.length > 0 && chain.at(-1)!.ownerId === ownerId ? { ownerChain: chain } : {};
}

function importedSpace(sp: SpaceInfo): SpaceInfo {
  const ownerId = clampString(sp.ownerId, MAX_ID_LEN);
  return {
    id: sp.id,
    name: clampName(sp.name, MAX_DISPLAY_NAME_LEN) || sp.id,
    rooms: importedRooms(sp.rooms),
    ...(typeof sp.customSignalingUrl === 'string' && !signalingUrlError(sp.customSignalingUrl) ? { customSignalingUrl: sp.customSignalingUrl } : {}),
    ...(typeof sp.joinSecret === 'string' ? { joinSecret: sp.joinSecret } : {}),
    ...(isSpaceKey(sp.spaceKey) ? { spaceKey: sp.spaceKey } : {}),
    ...(ownerId ? { ownerId } : {}),
    ...ownerChainOf(ownerId, sp.ownerChain),
    ...(sp.bannerDataUrl !== undefined ? { bannerDataUrl: sanitizeBannerDataUrl(sp.bannerDataUrl) } : {}),
    ...(sp.uiAccentColor !== undefined ? { uiAccentColor: sanitizeUiAccentColor(sp.uiAccentColor) } : {}),
    ...(sp.note !== undefined ? { note: sanitizeSpaceNote(sp.note) } : {}),
    ...(sp.bannedUsers !== undefined ? { bannedUsers: sanitizeBanList(sp.bannedUsers) } : {}),
    ...(sp.locked !== undefined ? { locked: sp.locked === true } : {}),
    ...(sp.sharedFoldersOff !== undefined ? { sharedFoldersOff: sp.sharedFoldersOff === true } : {}),
    ...(sp.spaceChatOff !== undefined ? { spaceChatOff: sp.spaceChatOff === true } : {}),
    ...(sp.fallbackSignalingUrls !== undefined ? { fallbackSignalingUrls: sanitizeSignalingEndpoints(sp.fallbackSignalingUrls) } : {}),
  };
}

/** The Space records a list may hold: an object with a name and an id that is its own sanitized form. Records are kept whole, since load must keep local state. */
function wellFormedSpaces(entries: unknown[]): SpaceInfo[] {
  return entries.filter(
    (sp): sp is SpaceInfo =>
      typeof sp === 'object' && sp !== null && typeof (sp as SpaceInfo).name === 'string' &&
      typeof (sp as SpaceInfo).id === 'string' && (sp as SpaceInfo).id !== '' && sanitizeSpaceOrRoomId((sp as SpaceInfo).id) === (sp as SpaceInfo).id,
  );
}

/**
 * The settings a backup file carries, or null when it is not one. Validated per
 * key against the schema defaults so one bad entry drops alone rather than
 * rejecting the file (the `normalizeManifestEntry` rule), and re-filtered by the
 * export policy so a hand-edited file can't smuggle in a `userId` or a device
 * id. Tokens are stripped again on the way in: a foreign token is never trusted.
 * The display name, avatar and accents pass the rules the wire's
 * copies pass, since every reader trusts them unchecked.
 */
export function readSettingsBackup(raw: unknown): Partial<PersistedSettings> | null {
  if (typeof raw !== 'object' || raw === null || isNewerBackup(raw)) return null;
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
    const name = clampName(out.displayName, MAX_DISPLAY_NAME_LEN);
    if (name) out.displayName = name;
    else delete out.displayName;
  }
  if (out.avatarDataUrl !== undefined) out.avatarDataUrl = sanitizeAvatarDataUrl(out.avatarDataUrl);
  if (out.accentColor !== undefined) out.accentColor = sanitizeAccentColor(out.accentColor);
  if (out.uiAccentColor !== undefined) out.uiAccentColor = sanitizeAccentColor(out.uiAccentColor);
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
  if (out.spaces) out.spaces = out.spaces.map(importedSpace);
  return out;
}

/** Union by id, the first record of an id winning, so the LOCAL one wins on overlap: it is fresher. */
export function mergeImportedSpaces(local: SpaceInfo[], imported: SpaceInfo[]): SpaceInfo[] {
  const known = new Set(local.map((sp) => sp.id));
  const fresh: SpaceInfo[] = [];
  for (const sp of imported) {
    if (known.has(sp.id)) continue;
    known.add(sp.id);
    fresh.push(sp);
  }
  return [...local, ...stripLocalState(fresh)];
}
