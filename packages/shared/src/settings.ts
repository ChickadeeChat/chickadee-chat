/**
 * Client-persisted settings schema + defaults (written to Electron userData by
 * the desktop app; the server never sees these).
 */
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
   * Per-space secret proving this client owns its `userId` here — minted
   * locally on first join to the Space and replayed on every join/reconnect
   * (see the protocol's `join.identityToken`). Losing it means the server
   * refuses this userId until its binding is cleared by a full signaling
   * restart, so it must be persisted, never regenerated on a whim.
   * undefined = not yet minted (a Space last joined by a pre-update client).
   */
  identityToken?: string;
  /**
   * Stable userId of this Space's creator/owner — currently the only member
   * allowed to set/change the banner. null/undefined = unknown/unclaimed:
   * either a pre-existing Space created before this feature shipped, or (rare)
   * a Space whose server-side owner record was lost across a full server
   * restart. Any future owner-exclusive feature (kick, room-edit gating, etc.)
   * should reuse this field rather than inventing a parallel ownership notion.
   */
  ownerId?: string | null;
  /**
   * Space banner — a hero image shown full-bleed behind the centered name in
   * the sidebar header (replaces the old small circular Space icon entirely).
   * WebP/JPEG, authored for the sidebar's widest resizable state. null/undefined
   * = no banner (flat compact header, name only).
   */
  bannerDataUrl?: string | null;
  /**
   * Mirror of the Space's ban list, persisted by EVERY member (it arrives on
   * space-wide `ban-state` broadcasts). Only the owner's copy is authoritative
   * enough to matter: after a signaling-server restart wipes the in-memory
   * list, the (possibly newly transferred) owner re-seeds it via
   * `seed-moderation`. undefined = never seen a ban-state (treat as []).
   */
  bannedUsers?: BannedUser[];
  /**
   * Mirror of the Space's lock-to-newcomers flag, persisted like `bannedUsers`
   * and re-seeded by the owner the same way. undefined = never seen (false).
   */
  locked?: boolean;
  /**
   * Mirror of the Space's backup signaling servers, persisted like
   * `bannedUsers`/`locked` and re-seeded by the owner the same way.
   *
   * Space-scoped rather than a per-user preference because failover only works
   * if EVERY member walks the same list in the same order — a member with a
   * list nobody else has fails over alone into a working-but-empty room. Every
   * member persists it because it cannot be delivered through the server it
   * exists to replace; it has to already be on disk. undefined = never seen ([]).
   */
  fallbackSignalingUrls?: string[];
}

/** Active color theme identifier. */
export type ThemeName = 'light' | 'dark';

/**
 * How much animated movement the UI should use.
 * `system` follows the OS `prefers-reduced-motion` setting (which Windows drives
 * from Accessibility → Visual effects → Animation effects); the other two
 * override it in either direction.
 */
export type MotionPreference = 'system' | 'full' | 'reduced';

/**
 * Which soundboard tile element is replaced by the clip's trigger key.
 *
 * `off` leaves tiles alone; `icon` puts the key where the glyph would be;
 * `label` puts it where the clip's name would be. It is a SUBSTITUTION, not an
 * extra element — the tile keeps its geometry either way — so it only applies
 * to a tile whose replaced element is actually shown (see
 * `soundboardIconsEnabled` / `soundboardLabelsEnabled`) and which has a key
 * bound to its current position at all. Presets and peers' clips never do.
 */
export type SoundboardKeybindDisplay = 'off' | 'icon' | 'label';

/** A window rectangle in screen coordinates (DIP). x/y may be negative — a
 *  monitor arranged left of or above the primary has negative coordinates. */
export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the window sat, as one unit. Stored per display arrangement so a laptop
 *  that moves between desks gets the right placement at each. */
export interface WindowLayout {
  bounds: WindowRect;
  maximized: boolean;
}

/**
 * Outbound streaming quality tier. Governs the per-sender bitrate caps for
 * camera/screen video and the Opus audio target (see `computeMeshEncoding`).
 * `'max'` leaves video uncapped and audio stereo (Chromium defaults); the other
 * tiers progressively trade quality for bandwidth/CPU in the full mesh.
 */
export type VideoQuality = 'max' | 'high' | 'balanced' | 'saver';
export type AudioQuality = 'max' | 'high' | 'balanced' | 'saver';

/** Settings persisted to Electron userData (the renderer reads/writes via IPC). */
export interface PersistedSettings {
  /** Stable per-user id; generated once in main if missing. */
  userId: string;
  displayName: string;
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  /**
   * Per-Space memory of the endpoint that last produced a `welcome`, keyed by
   * spaceId, so relaunching mid-outage doesn't replay the walk from a primary
   * already known to be down.
   *
   * Deliberately NOT written back into SpaceInfo.customSignalingUrl: the
   * space-connection effect in App.tsx depends on that field and
   * `signaling.join` is not idempotent, so mutating it on failover would tear
   * down and rebuild the whole WebRTC mesh every time the endpoint changed.
   * This is an ordering hint, never a configuration change — and a time-bounded
   * one (see ENDPOINT_PREFERENCE_TTL_MS), so a group that failed over to a
   * backup drifts back to the primary once it recovers instead of staying on
   * the backup forever.
   */
  lastGoodSignalingUrl: Record<string, EndpointPreference>;
  chatVisible: boolean;
  noiseSuppression: boolean;
  /** Chromium echo-cancellation constraint on the local mic. */
  echoCancellation: boolean;
  /** Chromium automatic-gain-control constraint on the local mic. */
  autoGainControl: boolean;
  /** Listener-side auto-level: compress + makeup-gain incoming peer audio to even out quiet/loud talkers. */
  normalizeVoices: boolean;
  /** Per-peer output volume (0–2) keyed by stable userId, so manual boosts persist across sessions/reconnects. */
  peerVolumes: Record<string, number>;
  /** Per-peer screen-share audio volume (0–2), independent of peerVolumes (voice). Keyed by stable userId. */
  peerScreenVolumes: Record<string, number>;
  /**
   * How the mic transmits: 'voice' = gated by VAD threshold, 'ptt' =
   * push-to-talk via the hotkey.
   */
  inputMode: 'voice' | 'ptt';
  /** RMS gate level (0..1) for voice-activation mode. */
  vadThreshold: number;
  /** Hangover (ms) the voice-activation gate stays open after the level drops. */
  vadReleaseMs: number;
  /** Preferred mic deviceId, or '' for the system default. */
  inputDeviceId: string;
  /** Preferred speaker deviceId (setSinkId), or '' for the system default. */
  outputDeviceId: string;
  /** Electron accelerator for the global push-to-talk hotkey. */
  pushToTalkKey: string;
  /** 'hold' = mic live while key held; 'toggle' = press to unmute/mute. */
  pttMode: 'hold' | 'toggle';
  sfxEnabled: boolean;
  sfxVolume: number;
  /**
   * The cue for someone ARRIVING in your room. Keeps its historic name (it used
   * to cover both directions) so an existing "off" preference survives the split
   * — `sfxLeaveEnabled` falls back to this value when it has never been set.
   */
  sfxJoinLeaveEnabled: boolean;
  /** The cue for someone LEAVING your room. Absent = inherit sfxJoinLeaveEnabled. */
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
  /**
   * Read a room join/leave aloud ("Alice joined the room") in the arriving
   * peer's own synced voice, just after the cue. Off by default — it's chatty.
   */
  presenceTtsEnabled: boolean;
  /** Briefly highlight an arriving user's sidebar row + participant tile. */
  presencePulseEnabled: boolean;
  /**
   * Desktop notification when someone joins while the window is unfocused —
   * the only channel besides audio that reaches a fullscreen game. Off by default.
   */
  presenceNotifyEnabled: boolean;
  status: PresenceStatus;
  /** Custom status emoji ('' = none). Flat rather than nested so the renderer's
   *  getter/setter factory stays mechanical and the value reaches the sidebar's
   *  memo comparators as a primitive. */
  customStatusEmoji: string;
  /** Custom status text ('' = none), ≤ MAX_CUSTOM_STATUS_LEN graphemes. */
  customStatusText: string;
  /**
   * When the custom status should auto-clear (epoch ms), or null for never.
   * CLIENT-ONLY and deliberately never on the wire: the setting client is the
   * only one that needs to act on it, so peers are spared a field they'd have
   * to keep in sync, and the server stays stateless about it.
   */
  customStatusExpiresAt: number | null;
  /** Recently used custom statuses, most recent first, for one-tap re-use. */
  recentCustomStatuses: CustomStatus[];
  /**
   * Whether to keep the recent-status list at all. Turning it off clears
   * `recentCustomStatuses` in the same write — "remember" being off and a
   * stale list still sitting on disk is exactly what a user turning this off
   * is asking not to happen.
   */
  rememberRecentStatuses: boolean;
  micVolume: number;
  /** Master output volume multiplier (0–1) applied to all peer audio. */
  outputVolume: number;
  muteKey: string;
  muteMode: 'hold' | 'toggle';

  cameraResolution: string;
  cameraFramerate: string;
  screenResolution: string;
  screenFramerate: string;
  /** Outbound video quality tier (bitrate caps for camera + screen). */
  videoQuality: VideoQuality;
  /** Outbound audio quality tier (Opus bitrate cap + mono/stereo). */
  audioQuality: AudioQuality;
  /**
   * Total outbound bitrate (in Mbps) the single stage stream may consume across
   * all its viewers combined. Caps per-viewer bitrate to budget/viewers so the
   * full mesh stays safe as a room fills. `0` = unlimited (tier cap only).
   */
  uploadBudgetMbps: number;
  uiScale: number;
  /** Open the app automatically when the OS starts (packaged builds). */
  launchOnStartup: boolean;
  /** What the window 'X' does: 'quit' the app or hide to 'tray'. */
  closeBehavior: 'quit' | 'tray';
  /** Pin the window above all other apps. */
  alwaysOnTop: boolean;
  /**
   * Reopen the window where it was left. Off = always open centered at the
   * default size. Turning it off also clears `windowBounds`/`windowMaximized`,
   * so re-enabling starts from the current window rather than a stale rect.
   */
  rememberWindowBounds: boolean;
  /**
   * Last NORMAL (un-maximized) window rect, or null to open at the default
   * size. `width` is only ever recorded in full view — the compact dock's width
   * derives from `sidebarWidthScale` — while x/y/height are shared by both
   * modes, matching the compact↔full transition's "position and height stay
   * continuous" rule. Restored bounds are always clamped onto a live display
   * before use: the window is frameless, so an off-screen restore would leave
   * no title bar to drag it back with.
   *
   * This pair is the MOST RECENT placement from any arrangement; it's what a
   * first visit to an unseen display setup falls back to (see `windowLayouts`).
   */
  windowBounds: WindowRect | null;
  /** Reopen maximized (only meaningful outside compact mode, which can't maximize). */
  windowMaximized: boolean;
  /**
   * Remembered placement per display ARRANGEMENT, keyed by a fingerprint of all
   * connected displays (see `displaySignature`) — so a laptop docked to an
   * ultrawide at the office and running standalone on the train each reopen
   * where they were last left, instead of overwriting each other. An unseen
   * arrangement falls back to `windowBounds`/`windowMaximized` (clamped onto
   * whatever displays are actually present), which beats jumping to the
   * centered default just because a monitor was added.
   */
  windowLayouts: Record<string, WindowLayout>;
  /** Active color theme. */
  theme: ThemeName;
  /** How much animated movement to use; `system` defers to the OS preference. */
  motionPreference: MotionPreference;
  /**
   * Master switch for room text chat. Off removes the user from it entirely —
   * no title-bar toggle, no panel, and inbound messages are dropped before they
   * reach the log, the unread badges, notifications or read-aloud. Reactions
   * ride the same wire message but are a separate feature and keep working.
   */
  chatEnabled: boolean;
  /** Chat Font Scale (relative to normal, e.g. 0.5 to 2.0). */
  chatFontScale: number;
  /** Which side of the room the chat panel docks on. */
  chatPosition: 'left' | 'right';
  /**
   * Room chat panel width in PIXELS. A plain width, not a scale: the panel is a
   * fixed-width column that the room flexes around, and the divider that sets it
   * works in pixels. Clamped to PANEL_MIN_WIDTH..PANEL_MAX_WIDTH on read.
   */
  chatPanelWidth: number;
  /** Show a small avatar beside each group of chat messages; off reclaims the gutter on a narrow panel. */
  chatShowAvatars: boolean;
  /** Keep room chat on disk so it survives room switches and restarts; off also erases what's stored. */
  chatHistoryPersist: boolean;
  /** Sidebar Width Scale (relative to normal, e.g. 1.0 to 2.0). */
  sidebarWidthScale: number;
  /** Read incoming chat messages aloud (Web Speech API) when the app is unfocused. */
  chatTtsEnabled: boolean;
  /** Speak the "[name] says:" prefix before each read-aloud message; false = message text only. */
  chatTtsSpeakName: boolean;
  /** Also read your own sent chat messages aloud, not just incoming ones. */
  chatTtsSpeakOwnMessages: boolean;
  /** Read chat messages aloud even while the app window is focused (not just unfocused). */
  chatTtsSpeakWhenFocused: boolean;
  /** Generic TTS voice-category id peers use to read this user's chat aloud (e.g. 'uk-female'); '' = system default. */
  voicePreference: string;
  /** User's custom avatar as a base64 data URL (128×128 WebP/JPEG), or null. */
  avatarDataUrl: string | null;
  /** User-chosen accent color (`#rrggbb`), or '' to fall back to an auto-assigned color. */
  accentColor: string;
  defaultVideoAction: 'camera' | 'screen';
  deafenKey: string;
  deafenMode: 'hold' | 'toggle';
  cameraKey: string;
  screenShareKey: string;
  chatPanelKey: string;
  soundboardPanelKey: string;
  ttsToggleKey: string;
  ttsStopKey: string;
  /** Sidebar-only dock mode: window shrinks, room header/grid/control-bar hidden. */
  compactMode: boolean;
  /** Whether the sidebar ROOMS section is collapsed. */
  roomsSectionCollapsed: boolean;
  /** Hide the space banner image and show a shorter, text-only header instead. */
  hideSpaceBanner: boolean;
  /** Custom favorite emojis for the picker. */
  customEmojis: string[];
  /** Exactly 6 emojis used for quick reactions in the UI. */
  quickReactions: string[];
  /**
   * Master switch for emoji reactions. Does NOT alone control the
   * control-bar "React" button's visibility anymore (see
   * `reactionsButtonEnabled`) — off still hides it (the button requires
   * both), but on alone isn't sufficient either.
   */
  reactionsEnabled: boolean;
  /**
   * Show the control-bar "React" button. ANDed with `reactionsEnabled` — the
   * button only shows when both are on. Lets a user hide their own reaction
   * UI while still seeing floating reactions others trigger.
   */
  reactionsButtonEnabled: boolean;
  /** Master switch for the file-transfer trust list (pause without clearing it). */
  autoAcceptEnabled: boolean;
  /**
   * Users whose file transfers auto-accept (skip the prompt + save dialog and
   * stream straight to Downloads). Keyed by stable userId; displayName is a
   * snapshot from when trust was granted so the Settings list renders offline
   * users too.
   */
  autoAcceptUsers: { userId: string; displayName: string }[];
  /**
   * Master switch for the whole P2P soundboard feature: background manifest
   * sync, playback, and the local ingest ffmpeg pipeline all gate on this.
   * Does NOT alone control the control-bar button's visibility anymore (see
   * `soundboardButtonEnabled`) — off still hides it (the button requires
   * both), but on alone isn't sufficient either.
   */
  soundboardEnabled: boolean;
  /** Soundboard clip playback volume (0-2) — separate from sfxVolume since these are full-fidelity user clips, not UI chimes. */
  soundboardVolume: number;
  /**
   * Show the title-bar Soundboard toggle (the button that opens the soundboard
   * side panel, beside the Chat toggle). ANDed with `soundboardEnabled` — the
   * toggle only shows when both are on, so it can never open a panel for a
   * fully-disabled feature. Lets a user hide their own trigger UI while still
   * hearing sounds others trigger. Turning it off also closes an open panel,
   * which would otherwise be stranded with no way to dismiss it.
   */
  soundboardButtonEnabled: boolean;
  /** Soundboard side panel open (the counterpart to `chatVisible`). */
  soundboardPanelVisible: boolean;
  /** Soundboard panel width in PIXELS — see `chatPanelWidth`. */
  soundboardPanelWidth: number;
  /** Which side of the room the soundboard panel docks on. */
  soundboardPosition: 'left' | 'right';
  /**
   * Order of the two side panels within a side. Only has a visible effect when
   * both are docked on the SAME side — with one each side there is nothing to
   * reorder, which is why the two position settings alone can't express it.
   */
  swapSidePanels: boolean;
  /** Show/allow the bundled preset clips; off = only your own custom clips. */
  soundboardPresetsEnabled: boolean;
  /**
   * Custom (user-added) clips specifically — playing your own, hearing
   * others', adding new ones, and background sync all gate on this. Off does
   * NOT delete clips you've already added; it just stops them syncing out
   * and stops new ones being added. Presets are unaffected.
   */
  soundboardCustomEnabled: boolean;
  /**
   * Show an icon on every soundboard tile. Off centres the clip's name in the
   * tile instead of bottom-aligning it under a glyph; tile SIZE is unchanged
   * either way, so the grid stays uniform. Purely presentational and purely
   * local — it doesn't stop icons being stored, picked, or advertised.
   */
  soundboardIconsEnabled: boolean;
  /**
   * Show text labels on every soundboard tile. Off centres the glyph in the
   * tile (or renders an empty pad when icons are also off). Purely
   * presentational and purely local.
   */
  soundboardLabelsEnabled: boolean;
  /**
   * Show each tile's trigger key in place of its icon or its label. Purely
   * presentational and purely local; only tiles bound to a trigger position
   * (i.e. your own active clips) have a key to show.
   */
  soundboardKeybindDisplay: SoundboardKeybindDisplay;
  /** Index-aligned accelerators for the 12 trigger POSITIONS; '' is unbound. Readers must guard with Array.isArray. */
  soundboardHotkeys: string[];
  /** Index-aligned MIDI note numbers for the same positions; null is unbound. */
  soundboardMidiNotes: (number | null)[];
  /** Whether position hotkeys fire while another app is focused. Off restricts them to the before-input path. */
  soundboardHotkeysGlobal: boolean;
  /** Whether to open Web MIDI and listen for pad presses at all. */
  soundboardMidiEnabled: boolean;
}

export const DEFAULT_ROOMS: Room[] = [
  { id: 'general', label: 'General', icon: 'chat-bubble', type: 'hybrid' },
  { id: 'gaming', label: 'Gaming', icon: 'dice-twenty-faces-twenty', type: 'hybrid' },
  { id: 'lounge', label: 'Lounge', icon: 'sofa', type: 'hybrid' },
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
    vadThreshold: 0.1,
    vadReleaseMs: 500,
    inputDeviceId: '',
    outputDeviceId: '',
    // Default to unbound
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
    uploadBudgetMbps: 12,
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
    chatFontScale: 1.0,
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
    quickReactions: ['🔥', '😂', '👍', '❤️', '🎉', '💀'],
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
 * Must run against the RAW parsed settings file, before defaultSettings() is
 * merged in — that merge fills in every key, after which "the user never set
 * this" and "the user set it to the default" are indistinguishable. So this is
 * the only layer that can honour an old preference; a renderer-side `??`
 * fallback on the merged snapshot silently never fires.
 *
 * Pure (plain objects in, a new object out) so it's unit-testable without an
 * Electron runtime — same split as windowSize/hotkeyLogic on the main side.
 */
export function migrateLegacySettings(
  stored: Record<string, unknown>,
  merged: PersistedSettings,
): PersistedSettings {
  const next = { ...merged };

  // `sfxJoinLeaveEnabled` covered arrivals AND departures until they became two
  // cues with two toggles. Someone who had it off must not have the departure
  // cue handed back to them by the split.
  if (!('sfxLeaveEnabled' in stored) && typeof stored.sfxJoinLeaveEnabled === 'boolean') {
    next.sfxLeaveEnabled = stored.sfxJoinLeaveEnabled;
  }

  // The side panels were sized by a 1.0-2.0 scale of a 280px base before they
  // became plain fixed-width columns. Carry a width the user chose across the
  // representation change rather than snapping their panel back to the default.
  if (!('chatPanelWidth' in stored) && typeof stored.chatWidthScale === 'number') {
    next.chatPanelWidth = Math.round(280 * stored.chatWidthScale);
  }
  if (!('soundboardPanelWidth' in stored) && typeof stored.soundboardWidthScale === 'number') {
    next.soundboardPanelWidth = Math.round(280 * stored.soundboardWidthScale);
  }

  return next;
}
