import {
  DEFAULT_ROOMS,
  defaultSettings,
  sanitizeCustomStatus,
  type CustomStatus,
  type EndpointPreference,
  type PersistedSettings,
  type Room,
  type SpaceInfo,
} from '@chickadee/shared';
import { normalizeHotkeys, normalizeMidiNotes } from './soundboardPositions';

export type { Room, SpaceInfo };
export { DEFAULT_ROOMS };

/**
 * Settings persisted to Electron userData. Main hands the initial snapshot to
 * the renderer synchronously (via the config bridge); writes go back over IPC.
 * Falls back to localStorage only if the bridge is absent (dev/browser).
 */
function initialSettings(): PersistedSettings {
  const fromBridge = window.chickadee?.settings;
  if (fromBridge) return fromBridge;
  let settings = defaultSettings();
  try {
    const raw = localStorage.getItem('chickadee.settings');
    if (raw) {
      settings = { ...settings, ...(JSON.parse(raw) as Partial<PersistedSettings>) };
    }
  } catch {
    /* ignore */
  }

  if (!settings.userId) {
    settings.userId = typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
    try {
      localStorage.setItem('chickadee.settings', JSON.stringify(settings));
    } catch {
      /* ignore */
    }
  }
  return settings;
}

let cache = initialSettings();

function persist(partial: Partial<PersistedSettings>): void {
  cache = { ...cache, ...partial };
  const save = window.chickadee?.saveSettings;
  if (save) {
    void save(partial);
  } else {
    try {
      localStorage.setItem('chickadee.settings', JSON.stringify(cache));
    } catch {
      /* ignore */
    }
  }
}

/** Schema defaults, used as read fallbacks for settings files written before a key existed. */
const DEFAULTS = defaultSettings();

/** Typed getter for one settings key: cached value, else the schema default. */
function getter<K extends keyof PersistedSettings>(key: K): () => PersistedSettings[K] {
  return () => (cache[key] ?? DEFAULTS[key]) as PersistedSettings[K];
}

/** Typed setter for one settings key: merge + persist through the IPC/localStorage path. */
function setter<K extends keyof PersistedSettings>(key: K): (value: PersistedSettings[K]) => void {
  return (value) => persist({ [key]: value } as Partial<PersistedSettings>);
}

// Plain key-mirroring accessors come from the getter/setter factory; anything
// with derivation (rooms-from-active-space, keyed-map writes) stays hand-written
// below it.
export const store = {
  getUserId: (): string => cache.userId,
  getName: getter('displayName'),
  setName: setter('displayName'),
  getSpaces: getter('spaces'),
  setSpaces: setter('spaces'),
  getActiveSpaceId: getter('activeSpaceId'),
  setActiveSpaceId: setter('activeSpaceId'),
  getLastGoodSignalingUrl: (spaceId: string): EndpointPreference | undefined =>
    (cache.lastGoodSignalingUrl ?? {})[spaceId],
  setLastGoodSignalingUrl: (spaceId: string, url: string): void =>
    persist({
      lastGoodSignalingUrl: {
        ...(cache.lastGoodSignalingUrl ?? {}),
        [spaceId]: { url, at: Date.now() },
      },
    }),
  getRooms: (): Room[] => {
    const active = cache.spaces.find((s) => s.id === cache.activeSpaceId);
    return active ? active.rooms : [];
  },
  setRooms: (rooms: Room[]): void => {
    const nextSpaces = cache.spaces.map((s) =>
      s.id === cache.activeSpaceId ? { ...s, rooms } : s
    );
    persist({ spaces: nextSpaces });
  },
  getChatVisible: getter('chatVisible'),
  setChatVisible: setter('chatVisible'),
  getNoiseSuppression: getter('noiseSuppression'),
  setNoiseSuppression: setter('noiseSuppression'),
  getEchoCancellation: getter('echoCancellation'),
  setEchoCancellation: setter('echoCancellation'),
  getAutoGainControl: getter('autoGainControl'),
  setAutoGainControl: setter('autoGainControl'),
  getNormalizeVoices: getter('normalizeVoices'),
  setNormalizeVoices: setter('normalizeVoices'),
  getPeerVolumes: getter('peerVolumes'),
  setPeerVolume: (userId: string, volume: number): void =>
    persist({ peerVolumes: { ...(cache.peerVolumes ?? {}), [userId]: volume } }),
  getPeerScreenVolumes: getter('peerScreenVolumes'),
  setPeerScreenVolume: (userId: string, volume: number): void =>
    persist({ peerScreenVolumes: { ...(cache.peerScreenVolumes ?? {}), [userId]: volume } }),
  getAutoAcceptEnabled: getter('autoAcceptEnabled'),
  setAutoAcceptEnabled: setter('autoAcceptEnabled'),
  getAutoAcceptUsers: getter('autoAcceptUsers'),
  addAutoAcceptUser: (userId: string, displayName: string): void => {
    const current = cache.autoAcceptUsers ?? [];
    if (current.some((u) => u.userId === userId)) return;
    persist({ autoAcceptUsers: [...current, { userId, displayName }] });
  },
  removeAutoAcceptUser: (userId: string): void =>
    persist({ autoAcceptUsers: (cache.autoAcceptUsers ?? []).filter((u) => u.userId !== userId) }),
  getInputMode: getter('inputMode'),
  setInputMode: setter('inputMode'),
  getVadThreshold: getter('vadThreshold'),
  setVadThreshold: setter('vadThreshold'),
  getVadReleaseMs: getter('vadReleaseMs'),
  setVadReleaseMs: setter('vadReleaseMs'),
  getInputDeviceId: getter('inputDeviceId'),
  setInputDeviceId: setter('inputDeviceId'),
  getOutputDeviceId: getter('outputDeviceId'),
  setOutputDeviceId: setter('outputDeviceId'),
  getPushToTalkKey: getter('pushToTalkKey'),
  setPushToTalkKey: setter('pushToTalkKey'),
  getPttMode: getter('pttMode'),
  setPttMode: setter('pttMode'),
  getSfxEnabled: getter('sfxEnabled'),
  setSfxEnabled: setter('sfxEnabled'),
  getSfxVolume: getter('sfxVolume'),
  setSfxVolume: setter('sfxVolume'),
  getSfxJoinLeaveEnabled: getter('sfxJoinLeaveEnabled'),
  setSfxJoinLeaveEnabled: setter('sfxJoinLeaveEnabled'),
  // A plain mirror on purpose: the "inherit the old combined toggle" fallback
  // can't live here. Main merges defaultSettings() into the snapshot before the
  // renderer sees it, so by this point "never written" and "written as the
  // default" are indistinguishable — it runs in migrateLegacySettings instead.
  getSfxLeaveEnabled: getter('sfxLeaveEnabled'),
  setSfxLeaveEnabled: setter('sfxLeaveEnabled'),
  getSfxMuteEnabled: getter('sfxMuteEnabled'),
  setSfxMuteEnabled: setter('sfxMuteEnabled'),
  getSfxMuteOtherEnabled: getter('sfxMuteOtherEnabled'),
  setSfxMuteOtherEnabled: setter('sfxMuteOtherEnabled'),
  getSfxTransmitEnabled: getter('sfxTransmitEnabled'),
  setSfxTransmitEnabled: setter('sfxTransmitEnabled'),
  getSfxChatEnabled: getter('sfxChatEnabled'),
  setSfxChatEnabled: setter('sfxChatEnabled'),
  getSfxDeafenEnabled: getter('sfxDeafenEnabled'),
  setSfxDeafenEnabled: setter('sfxDeafenEnabled'),
  getSfxModerationEnabled: getter('sfxModerationEnabled'),
  setSfxModerationEnabled: setter('sfxModerationEnabled'),
  getSfxSpotlightEnabled: getter('sfxSpotlightEnabled'),
  setSfxSpotlightEnabled: setter('sfxSpotlightEnabled'),
  getSfxScreenShareEnabled: getter('sfxScreenShareEnabled'),
  setSfxScreenShareEnabled: setter('sfxScreenShareEnabled'),
  getSfxTransferEnabled: getter('sfxTransferEnabled'),
  setSfxTransferEnabled: setter('sfxTransferEnabled'),
  getSfxConnectionEnabled: getter('sfxConnectionEnabled'),
  setSfxConnectionEnabled: setter('sfxConnectionEnabled'),
  getBadgeNotificationsEnabled: getter('badgeNotificationsEnabled'),
  setBadgeNotificationsEnabled: setter('badgeNotificationsEnabled'),
  getPresenceTtsEnabled: getter('presenceTtsEnabled'),
  setPresenceTtsEnabled: setter('presenceTtsEnabled'),
  getPresencePulseEnabled: getter('presencePulseEnabled'),
  setPresencePulseEnabled: setter('presencePulseEnabled'),
  getPresenceNotifyEnabled: getter('presenceNotifyEnabled'),
  setPresenceNotifyEnabled: setter('presenceNotifyEnabled'),
  getStatus: getter('status'),
  setStatus: setter('status'),
  getCustomStatusEmoji: getter('customStatusEmoji'),
  setCustomStatusEmoji: setter('customStatusEmoji'),
  getCustomStatusText: getter('customStatusText'),
  setCustomStatusText: setter('customStatusText'),
  getCustomStatusExpiresAt: getter('customStatusExpiresAt'),
  setCustomStatusExpiresAt: setter('customStatusExpiresAt'),
  // Normalized on read rather than via getter(): `??` only catches
  // null/undefined, so a hand-edited or truncated file must not put a malformed
  // entry into the recents chips. Same reasoning as getSoundboardHotkeys below.
  getRecentCustomStatuses: (): CustomStatus[] =>
    Array.isArray(cache.recentCustomStatuses)
      ? cache.recentCustomStatuses
          .map((s) => sanitizeCustomStatus(s))
          .filter((s): s is CustomStatus => s !== null)
      : [],
  setRecentCustomStatuses: setter('recentCustomStatuses'),
  getRememberRecentStatuses: getter('rememberRecentStatuses'),
  setRememberRecentStatuses: setter('rememberRecentStatuses'),
  getMicVolume: getter('micVolume'),
  setMicVolume: setter('micVolume'),
  getOutputVolume: getter('outputVolume'),
  setOutputVolume: setter('outputVolume'),
  getMuteKey: getter('muteKey'),
  setMuteKey: setter('muteKey'),
  getMuteMode: getter('muteMode'),
  setMuteMode: setter('muteMode'),
  getDeafenKey: getter('deafenKey'),
  setDeafenKey: setter('deafenKey'),
  getDeafenMode: getter('deafenMode'),
  setDeafenMode: setter('deafenMode'),
  getCameraKey: getter('cameraKey'),
  setCameraKey: setter('cameraKey'),
  getScreenShareKey: getter('screenShareKey'),
  setScreenShareKey: setter('screenShareKey'),
  getChatPanelKey: getter('chatPanelKey'),
  setChatPanelKey: setter('chatPanelKey'),
  getSoundboardPanelKey: getter('soundboardPanelKey'),
  setSoundboardPanelKey: setter('soundboardPanelKey'),
  getTtsToggleKey: getter('ttsToggleKey'),
  setTtsToggleKey: setter('ttsToggleKey'),
  getTtsStopKey: getter('ttsStopKey'),
  setTtsStopKey: setter('ttsStopKey'),
  getCameraResolution: getter('cameraResolution'),
  setCameraResolution: setter('cameraResolution'),
  getCameraFramerate: getter('cameraFramerate'),
  setCameraFramerate: setter('cameraFramerate'),
  getScreenResolution: getter('screenResolution'),
  setScreenResolution: setter('screenResolution'),
  getScreenFramerate: getter('screenFramerate'),
  setScreenFramerate: setter('screenFramerate'),
  getVideoQuality: getter('videoQuality'),
  setVideoQuality: setter('videoQuality'),
  getAudioQuality: getter('audioQuality'),
  setAudioQuality: setter('audioQuality'),
  getUploadBudgetMbps: getter('uploadBudgetMbps'),
  setUploadBudgetMbps: setter('uploadBudgetMbps'),
  getUiScale: getter('uiScale'),
  setUiScale: setter('uiScale'),
  getLaunchOnStartup: getter('launchOnStartup'),
  setLaunchOnStartup: setter('launchOnStartup'),
  getCloseBehavior: getter('closeBehavior'),
  setCloseBehavior: setter('closeBehavior'),
  getAlwaysOnTop: getter('alwaysOnTop'),
  setAlwaysOnTop: setter('alwaysOnTop'),
  getRememberWindowBounds: getter('rememberWindowBounds'),
  // Turning it off clears the stored rect in the same write, so "off" really is
  // off and re-enabling starts from the current window, not a stale rect. (Main
  // owns writing windowBounds; this is the one place the renderer touches it.)
  setRememberWindowBounds: (on: boolean): void =>
    persist(
      on
        ? { rememberWindowBounds: true }
        : {
            rememberWindowBounds: false,
            windowBounds: null,
            windowMaximized: false,
            windowLayouts: {},
          },
    ),
  getTheme: getter('theme'),
  setTheme: setter('theme'),
  getMotionPreference: getter('motionPreference'),
  setMotionPreference: setter('motionPreference'),
  getChatFontScale: getter('chatFontScale'),
  setChatFontScale: setter('chatFontScale'),
  getChatEnabled: getter('chatEnabled'),
  setChatEnabled: setter('chatEnabled'),
  getChatPosition: getter('chatPosition'),
  setChatPosition: setter('chatPosition'),
  getChatPanelWidth: getter('chatPanelWidth'),
  setChatPanelWidth: setter('chatPanelWidth'),
  getChatShowAvatars: getter('chatShowAvatars'),
  setChatShowAvatars: setter('chatShowAvatars'),
  getChatHistoryPersist: getter('chatHistoryPersist'),
  /**
   * Turning history off also erases what's already stored, in the same action —
   * "off means off, not just stopped", matching setRememberWindowBounds.
   */
  setChatHistoryPersist: (on: boolean): void => {
    persist({ chatHistoryPersist: on });
    if (!on) void window.chickadee?.chatHistory?.clear();
  },
  getSidebarWidthScale: getter('sidebarWidthScale'),
  setSidebarWidthScale: setter('sidebarWidthScale'),
  getChatTtsEnabled: getter('chatTtsEnabled'),
  setChatTtsEnabled: setter('chatTtsEnabled'),
  getChatTtsSpeakName: getter('chatTtsSpeakName'),
  setChatTtsSpeakName: setter('chatTtsSpeakName'),
  getChatTtsSpeakOwnMessages: getter('chatTtsSpeakOwnMessages'),
  setChatTtsSpeakOwnMessages: setter('chatTtsSpeakOwnMessages'),
  getChatTtsSpeakWhenFocused: getter('chatTtsSpeakWhenFocused'),
  setChatTtsSpeakWhenFocused: setter('chatTtsSpeakWhenFocused'),
  getVoicePreference: getter('voicePreference'),
  setVoicePreference: setter('voicePreference'),
  getAvatarDataUrl: getter('avatarDataUrl'),
  setAvatarDataUrl: setter('avatarDataUrl'),
  getAccentColor: getter('accentColor'),
  setAccentColor: setter('accentColor'),
  getTilePattern: getter('tilePattern'),
  setTilePattern: setter('tilePattern'),
  getTilePatternsEnabled: getter('tilePatternsEnabled'),
  setTilePatternsEnabled: setter('tilePatternsEnabled'),
  getTilePatternsMonochrome: getter('tilePatternsMonochrome'),
  setTilePatternsMonochrome: setter('tilePatternsMonochrome'),
  getUiAccentColor: getter('uiAccentColor'),
  setUiAccentColor: setter('uiAccentColor'),
  getUseSpaceUiAccentColor: getter('useSpaceUiAccentColor'),
  setUseSpaceUiAccentColor: setter('useSpaceUiAccentColor'),
  getDefaultVideoAction: getter('defaultVideoAction'),
  setDefaultVideoAction: setter('defaultVideoAction'),
  getCompactMode: getter('compactMode'),
  setCompactMode: setter('compactMode'),
  getRoomsSectionCollapsed: getter('roomsSectionCollapsed'),
  setRoomsSectionCollapsed: setter('roomsSectionCollapsed'),
  getHideSpaceBanner: getter('hideSpaceBanner'),
  setHideSpaceBanner: setter('hideSpaceBanner'),
  getCustomEmojis: getter('customEmojis'),
  setCustomEmojis: setter('customEmojis'),
  getQuickReactions: getter('quickReactions'),
  setQuickReactions: setter('quickReactions'),
  getReactionsUseFavorites: getter('reactionsUseFavorites'),
  setReactionsUseFavorites: setter('reactionsUseFavorites'),
  getReactionsEnabled: getter('reactionsEnabled'),
  setReactionsEnabled: setter('reactionsEnabled'),
  getReactionsButtonEnabled: getter('reactionsButtonEnabled'),
  setReactionsButtonEnabled: setter('reactionsButtonEnabled'),
  getSoundboardEnabled: getter('soundboardEnabled'),
  setSoundboardEnabled: setter('soundboardEnabled'),
  getSoundboardVolume: getter('soundboardVolume'),
  setSoundboardVolume: setter('soundboardVolume'),
  getSoundboardButtonEnabled: getter('soundboardButtonEnabled'),
  setSoundboardButtonEnabled: setter('soundboardButtonEnabled'),
  getSoundboardPanelVisible: getter('soundboardPanelVisible'),
  setSoundboardPanelVisible: setter('soundboardPanelVisible'),
  getSoundboardPanelWidth: getter('soundboardPanelWidth'),
  setSoundboardPanelWidth: setter('soundboardPanelWidth'),
  getSoundboardPosition: getter('soundboardPosition'),
  setSoundboardPosition: setter('soundboardPosition'),
  getSwapSidePanels: getter('swapSidePanels'),
  setSwapSidePanels: setter('swapSidePanels'),
  getSoundboardPresetsEnabled: getter('soundboardPresetsEnabled'),
  setSoundboardPresetsEnabled: setter('soundboardPresetsEnabled'),
  getSoundboardCustomEnabled: getter('soundboardCustomEnabled'),
  setSoundboardCustomEnabled: setter('soundboardCustomEnabled'),
  getSoundboardShowPeerSounds: getter('soundboardShowPeerSounds'),
  setSoundboardShowPeerSounds: setter('soundboardShowPeerSounds'),
  getSoundboardIconsEnabled: getter('soundboardIconsEnabled'),
  setSoundboardIconsEnabled: setter('soundboardIconsEnabled'),
  getSoundboardLabelsEnabled: getter('soundboardLabelsEnabled'),
  setSoundboardLabelsEnabled: setter('soundboardLabelsEnabled'),
  getSoundboardKeybindDisplay: getter('soundboardKeybindDisplay'),
  setSoundboardKeybindDisplay: setter('soundboardKeybindDisplay'),
  // Normalized on read rather than via getter(): `??` only catches
  // null/undefined, so a corrupt or hand-edited value must not reach the
  // registration path.
  getSoundboardHotkeys: (): string[] => normalizeHotkeys(cache.soundboardHotkeys),
  setSoundboardHotkeys: setter('soundboardHotkeys'),
  getSoundboardMidiNotes: (): (number | null)[] => normalizeMidiNotes(cache.soundboardMidiNotes),
  setSoundboardMidiNotes: setter('soundboardMidiNotes'),
  getSoundboardHotkeysGlobal: getter('soundboardHotkeysGlobal'),
  setSoundboardHotkeysGlobal: setter('soundboardHotkeysGlobal'),
  getSoundboardMidiEnabled: getter('soundboardMidiEnabled'),
  setSoundboardMidiEnabled: setter('soundboardMidiEnabled'),
};
