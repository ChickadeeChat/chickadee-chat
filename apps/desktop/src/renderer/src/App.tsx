import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Play } from 'lucide-react';
import {
  DEFAULT_ICE_SERVERS,
  capacityForType,
  freshEndpointPreference,
  resolveEndpoints,
  sanitizeTilePattern,
  sanitizeUiAccentColor,
  type MotionPreference,
  type Room,
  type SoundboardKeybindDisplay,
  type ThemeName,
  type TilePatternId,
} from '@chickadee/shared';
import { useSignaling } from './hooks/useSignaling';
import { usePeerMesh } from './hooks/usePeerMesh';
import { useRoomChat } from './hooks/useRoomChat';
import { useChatPersistence } from './hooks/useChatPersistence';
import { useFloatParticles } from './hooks/useFloatParticles';
import { useSpacePresence } from './hooks/useSpacePresence';
import { useCustomStatus } from './hooks/useCustomStatus';
import { useSpaces, type AddSpaceResult } from './hooks/useSpaces';
import { useSpaceJoin } from './hooks/useSpaceJoin';
import { useAutoClearError } from './hooks/useAutoClearError';
import { useControlBarMenus } from './hooks/useControlBarMenus';
import { usePersistedState } from './hooks/usePersistedState';
import { useKeybindSync } from './hooks/useKeybindSync';
import { useVoiceActivation } from './hooks/useVoiceActivation';
import { useMediaDevices } from './hooks/useMediaDevices';
import { useSfxEvents } from './hooks/useSfxEvents';
import { useSfxSettings } from './hooks/useSfxSettings';
import { usePresenceEvents } from './hooks/usePresenceEvents';
import { useCustomSfx } from './hooks/useCustomSfx';
import { useTraySync } from './hooks/useTraySync';
import { usePeerVolumes, usePeerScreenVolumes } from './hooks/usePeerVolumes';
import { useStageSpotlight } from './hooks/useStageSpotlight';
import { useFileTransfers } from './hooks/useFileTransfers';
import { useSoundboardLibrary } from './hooks/useSoundboardLibrary';
import { useSoundboardPlayback } from './hooks/useSoundboardPlayback';
import { useSoundboardSync } from './hooks/useSoundboardSync';
import { useWindowFocus } from './hooks/useWindowFocus';
import { useAppUpdate } from './hooks/useAppUpdate';
import { useFillScreen } from './hooks/useFillScreen';
import { selectStage } from './lib/stageSelection';
import { contrastInk, resolveAccentColor, resolveOnAccent, withAlpha } from './lib/userColors';
import { resolveCustomStatus } from './lib/customStatus';
import { setOutputSink } from './lib/audioContext';
import {
  arrangePanels,
  computeDockBounds,
  computePanelLayout,
  dividerSideFor,
  orderPanels,
  panelOuterWidth,
  resolveBalanceDivider,
  resolveDockEdge,
  resolveRoomDivider,
} from './lib/sidePanels';
import { store } from './lib/settings';
import { useSoundboardHotkeys } from './hooks/useSoundboardHotkeys';
import { useMidiTriggers } from './hooks/useMidiTriggers';
import { Sidebar } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { ControlBar } from './components/ControlBar';
import { ParticipantTile } from './components/ParticipantTile';
import { ScreenView } from './components/ScreenView';
import { ChatPanel } from './components/ChatPanel';
import { SoundboardPanel } from './components/SoundboardPanel';
import type { ChatIdentity, ChatMessage } from './lib/chatTypes';
import { TransferTray } from './components/TransferTray';
import { UpdateCard } from './components/UpdateCard';
import { formatBytes } from './webrtc/fileTransferPolicy';
import { ReactionPopover } from './components/ReactionPopover';
import { UserContextMenu, type UserMenuTarget } from './components/UserContextMenu';
import { AudioDeviceMenu } from './components/AudioDeviceMenu';
import { InputModeMenu } from './components/InputModeMenu';
import { VideoMenu } from './components/VideoMenu';
import { Logo } from './components/Logo';
import { generateBadgeOverlay } from './lib/trayIcon';
import { Modal } from './components/Modal';
import { playSfx } from './lib/sfx';
import { AdvancedConnectionSettings } from './components/AdvancedConnectionSettings';

// Heavy, conditionally-mounted modals are code-split so their JS isn't parsed at
// cold start — each chunk loads the first time the modal opens. Named exports are
// adapted to the default-export shape React.lazy expects. Render sites are wrapped
// in <Suspense fallback={null}> (a modal popping in a frame late is imperceptible).
const ScreenSharePicker = lazy(() =>
  import('./components/ScreenSharePicker').then((m) => ({ default: m.ScreenSharePicker })),
);
const WelcomeWizard = lazy(() =>
  import('./components/WelcomeWizard').then((m) => ({ default: m.WelcomeWizard })),
);
const RoomModal = lazy(() => import('./components/RoomModal').then((m) => ({ default: m.RoomModal })));
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const SpaceSettingsModal = lazy(() =>
  import('./components/SpaceSettingsModal').then((m) => ({ default: m.SpaceSettingsModal })),
);
import { AboutModal } from './components/AboutModal';
import { LegalModal } from './components/LegalModal';
import { HelpModal } from './components/HelpModal';
import { speakChatMessage, cancelSpeech } from './lib/tts';
import { notify } from './lib/notify';
import { shouldSpeakChatMessage } from './lib/ttsTriggers';
import { initVoices } from './lib/voices';

/** Stable empty list, so a Space with no backups configured doesn't remint an
 *  array identity every render and churn the endpoint memo. */
const EMPTY_FALLBACKS: string[] = [];

function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'room';
}

export function App(): React.JSX.Element {
  const iceServers = useMemo(() => window.chickadee?.iceServers ?? DEFAULT_ICE_SERVERS, []);
  const signaling = useSignaling();
  // Media-constraint settings with side effects (mesh.*) keep explicit apply handlers below;
  // plain persisted mirrors use usePersistedState (seed from store + persist on change).
  const [noiseSuppression, setNoiseSuppression] = useState(() => store.getNoiseSuppression());
  const [echoCancellation, setEchoCancellation] = useState(() => store.getEchoCancellation());
  const [autoGainControl, setAutoGainControl] = useState(() => store.getAutoGainControl());
  const [normalizeVoices, applyNormalizeVoices] = usePersistedState(store.getNormalizeVoices, store.setNormalizeVoices);
  const [inputDeviceId, setInputDeviceId] = useState(() => store.getInputDeviceId());
  const [outputDeviceId, setOutputDeviceId] = useState(() => store.getOutputDeviceId());
  const [micVolume, applyMicVolume] = usePersistedState(store.getMicVolume, store.setMicVolume);
  const [outputVolume, applyOutputVolume] = usePersistedState(store.getOutputVolume, store.setOutputVolume);

  const [cameraResolution, applyCameraResolution] = usePersistedState(store.getCameraResolution, store.setCameraResolution);
  const [cameraFramerate, applyCameraFramerate] = usePersistedState(store.getCameraFramerate, store.setCameraFramerate);
  const [screenResolution, applyScreenResolution] = usePersistedState(store.getScreenResolution, store.setScreenResolution);
  const [screenFramerate, applyScreenFramerate] = usePersistedState(store.getScreenFramerate, store.setScreenFramerate);
  const [videoQuality, applyVideoQuality] = usePersistedState(store.getVideoQuality, store.setVideoQuality);
  const [audioQuality, applyAudioQuality] = usePersistedState(store.getAudioQuality, store.setAudioQuality);
  const [uploadBudgetMbps, applyUploadBudgetMbps] = usePersistedState(store.getUploadBudgetMbps, store.setUploadBudgetMbps);
  const [localAvatarUrl, setLocalAvatarUrl] = useState<string | null>(() => store.getAvatarDataUrl());
  const [localVoicePreference, setLocalVoicePreference] = useState(() => store.getVoicePreference());
  const [localAccentColor, setLocalAccentColor] = useState(() => store.getAccentColor());
  const [localTilePattern, setLocalTilePattern] = useState<TilePatternId>(() => sanitizeTilePattern(store.getTilePattern()));
  const userId = useMemo(() => store.getUserId(), []);
  // Our effective accent color: the chosen one, else a deterministic hash of our userId —
  // the same rule every peer applies to us, so self and remote views always agree.
  const selfColor = resolveAccentColor(localAccentColor, userId);
  // Which peers are watching OUR stage stream (their subscriptions include us) —
  // the count drives the adaptive upload budget for the high-quality stage
  // encoding; the names feed the "who's watching" display on the stage itself.
  const selfWatchers = useMemo(
    () => signaling.peers.filter((p) => p.videoSubscriptions?.includes(userId)),
    [signaling.peers, userId],
  );
  const selfWatcherCount = selfWatchers.length;
  // Which of our streams (if any) currently holds the room stage, per the
  // server-authoritative spotlight — 'stage' encoding for that kind, thumbnails else.
  const myStageKind: 'screen' | 'camera' | null =
    signaling.spotlightHolderId != null && signaling.spotlightHolderId === signaling.selfId
      ? signaling.spotlightKind
      : null;
  // The stage upload budget in bits/sec (0 = unlimited), from the user's Mbps setting.
  const uploadBudgetBps = uploadBudgetMbps > 0 ? uploadBudgetMbps * 1_000_000 : 0;
  // SFX toggles/volume + the "mute other" cue (also threaded into usePeerVolumes).
  // Read ahead of usePeerMesh so its onHealthChange callback below can use them.
  const {
    sfxEnabled,
    applySfxEnabled,
    sfxVolume,
    applySfxVolume,
    sfxJoinLeaveEnabled,
    applySfxJoinLeaveEnabled,
    sfxLeaveEnabled,
    applySfxLeaveEnabled,
    sfxMuteEnabled,
    applySfxMuteEnabled,
    sfxMuteOtherEnabled,
    applySfxMuteOtherEnabled,
    sfxTransmitEnabled,
    applySfxTransmitEnabled,
    sfxChatEnabled,
    applySfxChatEnabled,
    sfxDeafenEnabled,
    applySfxDeafenEnabled,
    sfxModerationEnabled,
    applySfxModerationEnabled,
    sfxSpotlightEnabled,
    applySfxSpotlightEnabled,
    sfxScreenShareEnabled,
    applySfxScreenShareEnabled,
    sfxTransferEnabled,
    applySfxTransferEnabled,
    sfxConnectionEnabled,
    applySfxConnectionEnabled,
    playMuteOtherCue,
  } = useSfxSettings();
  const { customSfxSlots, customSfxBusySlot, customSfxError, chooseFile: chooseCustomSfxFile, resetSlot: resetCustomSfxSlot, previewSlot: previewCustomSfxSlot } = useCustomSfx();
  const onLinkHealthChange = useCallback(
    (_peerId: string, health: 'ok' | 'recovering' | 'failed') => {
      if (!sfxEnabled || !sfxConnectionEnabled) return;
      if (health === 'recovering') playSfx('connection-warn', sfxVolume);
      else if (health === 'failed') playSfx('connection-lost', sfxVolume);
      else playSfx('connection-restored', sfxVolume);
    },
    [sfxEnabled, sfxConnectionEnabled, sfxVolume],
  );
  const mesh = usePeerMesh(signaling, iceServers, noiseSuppression, micVolume, cameraResolution, cameraFramerate, screenResolution, screenFramerate, videoQuality, audioQuality, echoCancellation, autoGainControl, inputDeviceId, localAvatarUrl, localVoicePreference, localAccentColor, userId, myStageKind, selfWatcherCount, uploadBudgetBps, onLinkHealthChange, () => {
    // The selected input device vanished (unplugged, OS default-device swap)
    // and the mic fell back to the system default — clear the now-stale
    // persisted choice so future attempts don't keep re-pinning a dead id.
    setInputDeviceId('');
    store.setInputDeviceId('');
  });

  const [displayName, setDisplayName] = useState(() => store.getName());
  const [currentRoomId, setCurrentRoomId] = useState<string | null>(null);
  const leaveRoom = useCallback(() => {
    signaling.joinRoom(null);
    setCurrentRoomId(null);
  }, [signaling.joinRoom]);
  const {
    spaces,
    currentSpaceId,
    rooms,
    switchSpace,
    addSpace,
    deleteSpace,
    initFirstSpace,
    updateRooms,
    updateSpaceSettings,
    updateSpaceBanner,
    updateSpaceUiAccent,
    updateSpaceOwnerId,
    updateSpaceModeration,
    ensureSpaceIdentityToken,
    pendingOwnerClaimSpaceId,
    clearPendingOwnerClaim,
  } = useSpaces(leaveRoom, signaling.verifySpace, userId);
  const spaceJoin = useSpaceJoin(addSpace);

  // Chat off wins over a remembered-open panel at launch: the effect below would
  // close it a frame later anyway, after the window had already been widened for it.
  const [chatOpen, setChatOpen] = useState(() => store.getChatVisible() && store.getChatEnabled());
  const [compactMode, setCompactMode] = useState(() => store.getCompactMode());
  const [soundboardPanelOpen, setSoundboardPanelOpen] = useState(() => store.getSoundboardPanelVisible());
  const [soundboardPanelWidth, setSoundboardPanelWidth] = useState(() => store.getSoundboardPanelWidth());
  const [roomsSectionCollapsed, setRoomsSectionCollapsed] = useState(() => store.getRoomsSectionCollapsed());
  // Opt-in video: stable userIds whose video/screen we've joined ("Watch").
  // Session-only (cleared on room change); broadcast to the room via sink-state.
  const [videoSubscriptions, setVideoSubscriptions] = useState<string[]>([]);
  const joinVideo = useCallback(
    (uid: string) => setVideoSubscriptions((prev) => (prev.includes(uid) ? prev : [...prev, uid])),
    [],
  );
  const leaveVideo = useCallback(
    (uid: string) => setVideoSubscriptions((prev) => prev.filter((u) => u !== uid)),
    [],
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Room | null>(null);
  const [spaceSettingsTarget, setSpaceSettingsTarget] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [inputMode, applyInputMode] = usePersistedState<'voice' | 'ptt'>(store.getInputMode, store.setInputMode);
  const [vadThreshold, applyVadThreshold] = usePersistedState(store.getVadThreshold, store.setVadThreshold);
  const [vadReleaseMs, applyVadReleaseMs] = usePersistedState(store.getVadReleaseMs, store.setVadReleaseMs);
  // Persistent mute intent — a single master switch that survives input-mode
  // switches (open/voice/PTT). The mic gate (mesh.micEnabled) is forced off while
  // muted, regardless of mode; modes only manage the gate when unmuted.
  const [micMuted, setMicMuted] = useState(false);
  const [pushToTalkKey, applyPushToTalkKey] = usePersistedState(store.getPushToTalkKey, store.setPushToTalkKey);
  const [pttMode, applyPttMode] = usePersistedState<'hold' | 'toggle'>(store.getPttMode, store.setPttMode);
  const [muteKey, applyMuteKey] = usePersistedState(store.getMuteKey, store.setMuteKey);
  const [muteMode, applyMuteMode] = usePersistedState<'hold' | 'toggle'>(store.getMuteMode, store.setMuteMode);
  const [deafenKey, applyDeafenKey] = usePersistedState(store.getDeafenKey, store.setDeafenKey);
  const [deafenMode, applyDeafenMode] = usePersistedState<'hold' | 'toggle'>(store.getDeafenMode, store.setDeafenMode);
  const [cameraKey, applyCameraKey] = usePersistedState(store.getCameraKey, store.setCameraKey);
  const [screenShareKey, applyScreenShareKey] = usePersistedState(store.getScreenShareKey, store.setScreenShareKey);
  const [chatPanelKey, applyChatPanelKey] = usePersistedState(store.getChatPanelKey, store.setChatPanelKey);
  const [soundboardPanelKey, applySoundboardPanelKey] = usePersistedState(store.getSoundboardPanelKey, store.setSoundboardPanelKey);
  const [ttsToggleKey, applyTtsToggleKey] = usePersistedState(store.getTtsToggleKey, store.setTtsToggleKey);
  const [ttsStopKey, applyTtsStopKey] = usePersistedState(store.getTtsStopKey, store.setTtsStopKey);

  // Per-peer volume + click-to-silence (silence = volume 0, persisted by userId).
  const { volumes, handleVolumeChange, togglePeerMute, togglePeerMuteByUserId, mutedUserIds } =
    usePeerVolumes(signaling.peers, playMuteOtherCue);

  // Per-peer screen-share audio volume + click-to-silence — fully independent
  // of voice volume above (own persisted store, own live state).
  const {
    volumes: screenVolumes,
    handleVolumeChange: handleScreenVolumeChange,
    togglePeerMute: toggleScreenMute,
  } = usePeerScreenVolumes(signaling.peers);

  // Output device is a single global property of the shared audio context (all
  // playback funnels through it), so set the sink once here — not per-peer tile.
  useEffect(() => {
    setOutputSink(outputDeviceId ?? '');
  }, [outputDeviceId]);

  // Control-bar chevron popovers + reaction popover (open flags, anchors, timeouts).
  const menus = useControlBarMenus();

  const [settingsInitialTab, setSettingsInitialTab] = useState('profile');
  const [deafened, setDeafened] = useState(false);
  const lastJoinTimeRef = useRef<number>(0);

  const [badgeNotificationsEnabled, applyBadgeNotificationsEnabled] = usePersistedState(store.getBadgeNotificationsEnabled, store.setBadgeNotificationsEnabled);
  const [presenceTtsEnabled, applyPresenceTtsEnabled] = usePersistedState(store.getPresenceTtsEnabled, store.setPresenceTtsEnabled);
  const [presencePulseEnabled, applyPresencePulseEnabled] = usePersistedState(store.getPresencePulseEnabled, store.setPresencePulseEnabled);
  const [presenceNotifyEnabled, applyPresenceNotifyEnabled] = usePersistedState(store.getPresenceNotifyEnabled, store.setPresenceNotifyEnabled);
  const [unreadCount, setUnreadCount] = useState(0);
  // Messages missed while the chat panel itself is closed (independent of OS
  // window focus, unlike unreadCount above) — drives the title-bar Chat badge.
  const [chatUnreadCount, setChatUnreadCount] = useState(0);

  // File-transfer trust list. The store cache is what useFileTransfers reads at
  // offer time; this state mirror keeps the Settings list + modal checkbox live.
  const [autoAcceptEnabled, applyAutoAcceptEnabled] = usePersistedState(store.getAutoAcceptEnabled, store.setAutoAcceptEnabled);
  const [autoAcceptUsers, setAutoAcceptUsers] = useState(() => store.getAutoAcceptUsers());
  const handleTrustUser = useCallback((userId: string, displayName: string) => {
    store.addAutoAcceptUser(userId, displayName);
    setAutoAcceptUsers(store.getAutoAcceptUsers());
  }, []);
  const handleRemoveTrustedUser = useCallback((userId: string) => {
    store.removeAutoAcceptUser(userId);
    setAutoAcceptUsers(store.getAutoAcceptUsers());
  }, []);

  // Focus/visibility (gates animations + video decode). On focus gain: clear the
  // unread badge and stop any queued TTS backlog.
  const handleWindowFocus = useCallback(() => {
    setUnreadCount(0);
    cancelSpeech();
  }, []);
  const { windowFocused, windowVisible } = useWindowFocus(handleWindowFocus);
  const [uiScale, applyUiScale] = usePersistedState(store.getUiScale, store.setUiScale);
  const [chatFontScale, applyChatFontScale] = usePersistedState(store.getChatFontScale, store.setChatFontScale);
  const [chatPosition, applyChatPosition] = usePersistedState<'left' | 'right'>(store.getChatPosition, store.setChatPosition);
  const [soundboardPosition, applySoundboardPosition] = usePersistedState<'left' | 'right'>(store.getSoundboardPosition, store.setSoundboardPosition);
  const [swapSidePanels, applySwapSidePanels] = usePersistedState(store.getSwapSidePanels, store.setSwapSidePanels);
  const [chatPanelWidth, setChatPanelWidth] = useState(() => store.getChatPanelWidth());
  const [chatEnabled, applyChatEnabled] = usePersistedState(store.getChatEnabled, store.setChatEnabled);
  const [chatShowAvatars, applyChatShowAvatars] = usePersistedState(store.getChatShowAvatars, store.setChatShowAvatars);
  const [chatHistoryPersist, applyChatHistoryPersist] = usePersistedState(store.getChatHistoryPersist, store.setChatHistoryPersist);
  const [sidebarWidthScale, setSidebarWidthScale] = useState(() => store.getSidebarWidthScale());
  const [chatTtsEnabled, setChatTtsEnabled] = useState(() => store.getChatTtsEnabled());
  const [chatTtsSpeakName, applyChatTtsSpeakName] = usePersistedState(store.getChatTtsSpeakName, store.setChatTtsSpeakName);
  const [chatTtsSpeakOwnMessages, applyChatTtsSpeakOwnMessages] = usePersistedState(store.getChatTtsSpeakOwnMessages, store.setChatTtsSpeakOwnMessages);
  const [chatTtsSpeakWhenFocused, applyChatTtsSpeakWhenFocused] = usePersistedState(store.getChatTtsSpeakWhenFocused, store.setChatTtsSpeakWhenFocused);
  const [reactionsEnabled, applyReactionsEnabled] = usePersistedState(store.getReactionsEnabled, store.setReactionsEnabled);
  const [reactionsButtonEnabled, applyReactionsButtonEnabled] = usePersistedState(
    store.getReactionsButtonEnabled,
    store.setReactionsButtonEnabled,
  );
  const [soundboardEnabled, applySoundboardEnabled] = usePersistedState(store.getSoundboardEnabled, store.setSoundboardEnabled);
  const [soundboardVolume, applySoundboardVolume] = usePersistedState(store.getSoundboardVolume, store.setSoundboardVolume);
  const [soundboardButtonEnabled, applySoundboardButtonEnabled] = usePersistedState(
    store.getSoundboardButtonEnabled,
    store.setSoundboardButtonEnabled,
  );
  const [soundboardPresetsEnabled, applySoundboardPresetsEnabled] = usePersistedState(
    store.getSoundboardPresetsEnabled,
    store.setSoundboardPresetsEnabled,
  );
  const [soundboardCustomEnabled, applySoundboardCustomEnabled] = usePersistedState(
    store.getSoundboardCustomEnabled,
    store.setSoundboardCustomEnabled,
  );
  const [soundboardShowPeerSounds, applySoundboardShowPeerSounds] = usePersistedState(
    store.getSoundboardShowPeerSounds,
    store.setSoundboardShowPeerSounds,
  );
  const [soundboardIconsEnabled, applySoundboardIconsEnabled] = usePersistedState(
    store.getSoundboardIconsEnabled,
    store.setSoundboardIconsEnabled,
  );
  const [soundboardLabelsEnabled, applySoundboardLabelsEnabled] = usePersistedState(
    store.getSoundboardLabelsEnabled,
    store.setSoundboardLabelsEnabled,
  );
  const [soundboardKeybindDisplay, applySoundboardKeybindDisplay] = usePersistedState<SoundboardKeybindDisplay>(
    store.getSoundboardKeybindDisplay,
    store.setSoundboardKeybindDisplay,
  );
  // A trigger key goes in the icon's slot or the label's, so that slot has to
  // exist: the matching toggle is forced on for as long as it does.
  //
  // DERIVED rather than written through, which is what makes it revert on its
  // own — the stored preference is untouched underneath, so going back to Off
  // restores exactly what the user had, with no remembered-previous-value state
  // to keep in sync. The single expression of the rule; Settings only asks
  // whether the row is currently locked.
  const soundboardIconsShown = soundboardIconsEnabled || soundboardKeybindDisplay === 'icon';
  const soundboardLabelsShown = soundboardLabelsEnabled || soundboardKeybindDisplay === 'label';
  // Both the panel and Settings read these EFFECTIVE values (a forced row shows
  // on); the row's writer is disabled while forced, so the stored preference
  // underneath can't drift out from under the derivation.

  const [theme, applyTheme] = usePersistedState<ThemeName>(store.getTheme, store.setTheme);
  const [uiAccentColor, setUiAccentColorState] = usePersistedState<string>(
    store.getUiAccentColor,
    store.setUiAccentColor,
  );
  const [useSpaceUiAccentColor, setUseSpaceUiAccentColorState] = usePersistedState<boolean>(
    store.getUseSpaceUiAccentColor,
    store.setUseSpaceUiAccentColor,
  );
  const handleChangeUiAccent = useCallback(
    (color: string) => {
      setUiAccentColorState(color);
      setUseSpaceUiAccentColorState(false);
    },
    [setUiAccentColorState, setUseSpaceUiAccentColorState],
  );
  const [motionPreference, applyMotionPreference] = usePersistedState<MotionPreference>(
    store.getMotionPreference,
    store.setMotionPreference,
  );
  const [hideSpaceBanner, applyHideSpaceBanner] = usePersistedState(store.getHideSpaceBanner, store.setHideSpaceBanner);
  const [tilePatternsEnabled, applyTilePatternsEnabled] = usePersistedState(
    store.getTilePatternsEnabled,
    store.setTilePatternsEnabled,
  );
  const [tilePatternsMonochrome, applyTilePatternsMonochrome] = usePersistedState(
    store.getTilePatternsMonochrome,
    store.setTilePatternsMonochrome,
  );
  const [launchOnStartup, setLaunchOnStartup] = useState(() => store.getLaunchOnStartup());
  const [closeBehavior, applyCloseBehavior] = usePersistedState<'quit' | 'tray'>(store.getCloseBehavior, store.setCloseBehavior);
  const [alwaysOnTop, setAlwaysOnTop] = useState(() => store.getAlwaysOnTop());
  const [rememberWindowBounds, applyRememberWindowBounds] = usePersistedState(
    store.getRememberWindowBounds,
    store.setRememberWindowBounds,
  );
  const [activeVideoMode, setActiveVideoMode] = usePersistedState<'camera' | 'screen'>(store.getDefaultVideoAction, store.setDefaultVideoAction);

  // Connection params for the active space — defined early so effectiveUiAccentColor can read it.
  const activeSpace = spaces.find((s) => s.id === currentSpaceId);

  const effectiveUiAccentColor = useMemo(() => {
    if (useSpaceUiAccentColor && activeSpace?.uiAccentColor) {
      return sanitizeUiAccentColor(activeSpace.uiAccentColor) || '#ff6700';
    }
    if (uiAccentColor) {
      return sanitizeUiAccentColor(uiAccentColor) || '#ff6700';
    }
    return '#ff6700';
  }, [useSpaceUiAccentColor, activeSpace?.uiAccentColor, uiAccentColor]);

  // Apply effective UI accent color to root CSS variables
  useEffect(() => {
    const root = document.documentElement;
    if (effectiveUiAccentColor.toLowerCase() === '#ff6700') {
      root.style.removeProperty('--orange');
      root.style.removeProperty('--on-accent');
      root.style.removeProperty('--accent-ink');
    } else {
      root.style.setProperty('--orange', effectiveUiAccentColor);
      root.style.setProperty('--on-accent', resolveOnAccent(effectiveUiAccentColor));
      if (theme === 'dark') {
        root.style.setProperty('--accent-ink', effectiveUiAccentColor);
      } else {
        root.style.removeProperty('--accent-ink');
      }
    }
  }, [effectiveUiAccentColor, theme]);

  // Apply initial UI scale and whenever it changes
  useEffect(() => {
    window.chickadee?.setZoomFactor?.(uiScale);
  }, [uiScale]);

  // Apply theme by toggling the data-theme attribute on <html>.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Resolve the motion preference to a settled 'full' | 'reduced' on <html>, so
  // theme.css needs ONE reduced-motion rule block rather than one for the media
  // query and a duplicate for the manual override. 'system' keeps tracking the
  // OS preference live (Windows drives it from Accessibility → Visual effects →
  // Animation effects), so it flips without an app restart.
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = (): void => {
      const reduced = motionPreference === 'system' ? mq.matches : motionPreference === 'reduced';
      document.documentElement.setAttribute('data-motion', reduced ? 'reduced' : 'full');
    };
    apply();
    if (motionPreference !== 'system') return;
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [motionPreference]);

  // Apply always-on-top on mount and whenever it changes.
  useEffect(() => {
    void window.chickadee?.setAlwaysOnTop?.(alwaysOnTop);
  }, [alwaysOnTop]);

  // Read flags from the store (not React state) so these empty-deps callbacks stay stable.
  const handleNewMessage = useCallback((msg: ChatMessage) => {
    const focused = document.hasFocus();
    if (!focused) setUnreadCount((c) => c + 1);
    // A mention counts even with the panel open — that's the point of being
    // pinged. Everything else only counts while chat is hidden.
    if (msg.mentioned || !store.getChatVisible()) setChatUnreadCount((c) => c + 1);
    // Chat has no OS notification of its own (it would be far too noisy), but
    // being named directly while you're in another window is exactly the case
    // that warrants one.
    if (msg.mentioned && !focused) notify(`${msg.senderName} mentioned you`, msg.text);
    if (
      shouldSpeakChatMessage({
        chatTtsEnabled: store.getChatTtsEnabled(),
        // A reaction is a floating particle and never enters the log, so a
        // message reaching here is never one.
        isReaction: false,
        isSelf: false,
        windowFocused: focused,
        speakOwnMessages: store.getChatTtsSpeakOwnMessages(),
        speakWhenFocused: store.getChatTtsSpeakWhenFocused(),
      })
    ) {
      speakChatMessage(msg.senderName, msg.text, msg.voicePreference, store.getChatTtsSpeakName());
    }
  }, []);

  const handleSelfMessage = useCallback((msg: ChatMessage) => {
    if (
      shouldSpeakChatMessage({
        chatTtsEnabled: store.getChatTtsEnabled(),
        isReaction: false,
        isSelf: true,
        windowFocused: document.hasFocus(),
        speakOwnMessages: store.getChatTtsSpeakOwnMessages(),
        speakWhenFocused: store.getChatTtsSpeakWhenFocused(),
      })
    ) {
      // Own voice preference (not msg.voicePreference, which is only populated for peers).
      speakChatMessage(msg.senderName, msg.text, store.getVoicePreference(), store.getChatTtsSpeakName());
    }
  }, []);

  // The shell's floating-particle layer, shared by chat reactions and the
  // soundboard's "who played that" notes — one list, one MAX_FLOATS budget.
  const floatParticles = useFloatParticles({
    roomId: currentRoomId,
    // Purely decorative, so don't spawn particles nobody can see.
    isVisible: windowVisible,
  });

  const chat = useRoomChat({
    signaling,
    displayName,
    userId,
    roomId: currentRoomId,
    enabled: chatEnabled,
    spawnFloat: floatParticles.spawn,
    onNewMessage: handleNewMessage,
    onSelfMessage: handleSelfMessage,
  });

  useChatPersistence({
    spaceId: currentSpaceId,
    roomId: currentRoomId,
    messages: chat.messages,
    enabled: chatHistoryPersist && chatEnabled,
    hydrate: chat.hydrate,
  });

  // Erasing the stored logs has to take the live buffer with it: the panel is
  // the one place those messages are still visible, and a badge counting
  // messages that no longer exist is worse than no badge.
  const clearChatView = useCallback(() => {
    chat.hydrate([]);
    setChatUnreadCount(0);
  }, [chat.hydrate]);
  // Both modes (PTT / voice activation) gate the mic, so a live mic means we're
  // transmitting — which is also exactly the local "speaking" signal driving the
  // self ripple AND the broadcast (so every client renders an identical ripple).
  const transmitting = mesh.micEnabled;
  // What the mic button reflects: the persistent mute intent, independent of mode
  // and of the transient transmit gate (so it doesn't flicker with VAD/PTT).
  const micButtonOn = !micMuted;
  const selfSpeaking = transmitting;
  // Stable userIds of peers currently speaking — drives the compact sidebar's
  // per-avatar speaking outline (self handled separately via selfSpeaking).
  const speakingUserIds = useMemo(
    () => new Set(signaling.peers.filter((p) => p.speaking).map((p) => p.userId)),
    [signaling.peers],
  );

  const onboardingNeeded = !displayName;
  const inRoom = currentRoomId !== null;
  const currentRoom = rooms.find((r) => r.id === currentRoomId) ?? null;
  const currentRoomCap = capacityForType(currentRoom?.type);
  const totalInRoom = inRoom ? signaling.peers.length + 1 : 0;
  const rawUsers = useSpacePresence(signaling, signaling.rooms);

  // The USERS list shows only OTHER users — self has its own section at the
  // bottom of the sidebar, so listing self here would be redundant.
  const users = useMemo(
    () => rawUsers
      .filter((u) => u.id !== userId)
      .map((u) => ({ ...u, avatarUrl: u.avatarUrl ?? undefined })),
    [rawUsers, userId],
  );

  const handleSaveAvatar = useCallback(
    (dataUrl: string | null) => {
      setLocalAvatarUrl(dataUrl);
      store.setAvatarDataUrl(dataUrl);
      if (signaling.status === 'connected') {
        signaling.send({ type: 'avatar-state', avatarDataUrl: dataUrl });
      }
    },
    [signaling.status, signaling.send],
  );

  const applyVoicePreference = useCallback(
    (pref: string) => {
      setLocalVoicePreference(pref);
      store.setVoicePreference(pref);
      // Tell the room how to read our chat aloud (live update; also sent in join + on reconnect).
      if (signaling.status === 'connected') {
        signaling.send({ type: 'voice-state', voicePreference: pref });
      }
    },
    [signaling.status, signaling.send],
  );

  const handleSaveAccent = useCallback(
    (color: string) => {
      setLocalAccentColor(color);
      store.setAccentColor(color);
      // Sync our accent color space-wide so everyone recolors our tile/sidebar entry.
      if (signaling.status === 'connected') {
        signaling.send({ type: 'accent-state', accentColor: color });
      }
    },
    [signaling.status, signaling.send],
  );

  const handleSaveTilePattern = useCallback(
    (pattern: TilePatternId) => {
      setLocalTilePattern(pattern);
      store.setTilePattern(pattern);
      if (signaling.status === 'connected') {
        signaling.send({ type: 'tile-pattern-state', tilePattern: pattern });
      }
    },
    [signaling.status, signaling.send],
  );

  // Space Owner sets/clears the banner: persist locally immediately, and live-sync
  // only while connected to that same space (the server's owner check keys off
  // the current connection, so a sync while viewing another space would be a no-op anyway).
  const handleSaveBanner = useCallback(
    (spaceId: string, bannerDataUrl: string | null) => {
      updateSpaceBanner(spaceId, bannerDataUrl);
      if (spaceId === currentSpaceId && signaling.status === 'connected') {
        signaling.send({ type: 'set-banner', bannerDataUrl });
      }
    },
    [currentSpaceId, signaling.status, signaling.send, updateSpaceBanner],
  );

  const handleSaveSpaceUiAccent = useCallback(
    (spaceId: string, spaceUiAccent: string | null) => {
      updateSpaceUiAccent(spaceId, spaceUiAccent);
      if (spaceId === currentSpaceId && signaling.status === 'connected') {
        signaling.send({ type: 'set-space-ui-accent', uiAccentColor: spaceUiAccent });
      }
    },
    [currentSpaceId, signaling.status, signaling.send, updateSpaceUiAccent],
  );

  const handleClaimOwnership = useCallback(
    (spaceId: string) => {
      if (spaceId === currentSpaceId && signaling.status === 'connected') {
        signaling.send({ type: 'claim-ownership' });
      }
    },
    [currentSpaceId, signaling.status, signaling.send],
  );

  // Connection params for the active space — depend on these (not the whole
  // `spaces` array) so editing/deleting OTHER spaces doesn't tear down + reconnect
  // the active call (signaling.join always closes the socket and rebuilds the mesh).
  const activeSpaceSignalingUrl = activeSpace?.customSignalingUrl || '';
  const activeSpaceJoinSecret = activeSpace?.joinSecret || '';

  // The Space's own backup servers — owner-managed and synced to every member,
  // so the whole group walks the same list. Joined into the memo below by
  // signature, since the array identity changes on every presence update.
  const activeSpaceFallbacks = activeSpace?.fallbackSignalingUrls ?? EMPTY_FALLBACKS;
  const activeSpaceFallbacksKey = activeSpaceFallbacks.join('|');

  // Ordered signaling endpoints for the active Space: its pinned URL (or the app
  // default), then the Space's backups and any set via env. The connection
  // effect below depends on the joined SIGNATURE, never this array's identity —
  // signaling.join is not idempotent and rebuilds the whole WebRTC mesh, so a
  // new array each render would reconnect the call continuously.
  const signalingEndpoints = useMemo(
    () =>
      resolveEndpoints({
        spaceUrl: activeSpaceSignalingUrl,
        defaultUrl: window.chickadee?.signalingUrl ?? 'ws://localhost:8080',
        // The Space's synced list first, then the env escape hatch — the latter
        // is the one that still works with no server reachable at all (a .env
        // beside the exe), so it belongs last but must never be dropped.
        fallbackUrls: [...activeSpaceFallbacks, ...(window.chickadee?.fallbackSignalingUrls ?? [])],
        // Read imperatively, not as a dep: persisting a new last-known-good must
        // not recompute this list and reconnect the call that just succeeded.
        preferredUrl: currentSpaceId
          ? freshEndpointPreference(store.getLastGoodSignalingUrl(currentSpaceId), Date.now())
          : '',
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSpaceSignalingUrl, activeSpaceFallbacksKey, currentSpaceId],
  );
  const signalingEndpointsKey = signalingEndpoints.join('|');

  // --- Moderation: local authority + action senders ---
  // Owner (gold) is space-wide and persisted; moderator (silver) is the current
  // room's longest-present member, known only for the room we're in (the server
  // broadcasts moderator-state room-scoped, like the spotlight).
  const ownerUserId = activeSpace?.ownerId ?? null;
  const amOwner = !!userId && ownerUserId === userId;
  const amModerator = signaling.selfId != null && signaling.moderatorId === signaling.selfId;
  const moderatorUserId = amModerator
    ? userId
    : signaling.peers.find((p) => p.id === signaling.moderatorId)?.userId ?? null;

  // Transient moderation notice (room-kick received, locked-room pre-block).
  const [modNotice, setModNotice] = useAutoClearError(4000);
  // Right-click moderation menu target (from a USERS row or a participant tile).
  // Inert for plain members, so unauthorized right-clicks never set state (the
  // render site re-checks the full per-target authority matrix anyway).
  const [userMenu, setUserMenu] = useState<UserMenuTarget | null>(null);
  const openUserMenu = useCallback(
    (targetUserId: string, name: string, x: number, y: number) => {
      if (!amOwner && !amModerator) return;
      setUserMenu({ userId: targetUserId, name, x, y });
    },
    [amOwner, amModerator],
  );

  // Thin senders — authority is enforced server-side (canModerate); the UI only
  // hides what the local user isn't allowed to do.
  const kickUser = useCallback(
    (targetUserId: string, scope: 'room' | 'space') => signaling.send({ type: 'kick-user', userId: targetUserId, scope }),
    [signaling.send],
  );
  const kickFromRoom = useCallback((targetUserId: string) => kickUser(targetUserId, 'room'), [kickUser]);
  const kickFromSpace = useCallback((targetUserId: string) => kickUser(targetUserId, 'space'), [kickUser]);
  const banUser = useCallback(
    (targetUserId: string) => signaling.send({ type: 'ban-user', userId: targetUserId }),
    [signaling.send],
  );
  const unbanUser = useCallback(
    (targetUserId: string) => signaling.send({ type: 'unban-user', userId: targetUserId }),
    [signaling.send],
  );
  const toggleRoomLock = useCallback(
    (roomId: string, locked: boolean) => signaling.send({ type: 'set-room-lock', room: roomId, locked }),
    [signaling.send],
  );
  const toggleSpaceLock = useCallback(
    (locked: boolean) => signaling.send({ type: 'set-space-lock', locked }),
    [signaling.send],
  );
  const transferOwnership = useCallback(
    (toUserId: string) => signaling.send({ type: 'transfer-ownership', toUserId }),
    [signaling.send],
  );
  const saveSpaceFallbacks = useCallback(
    (urls: string[]) => signaling.send({ type: 'set-space-fallbacks', urls }),
    [signaling.send],
  );
  /**
   * '' = back to the app default. A purely LOCAL write, so it is the one
   * connection control that still works during a total outage — exactly when it
   * is needed. It feeds signalingEndpointsKey, so the reconnect is immediate.
   */
  const setActiveSpaceSignalingUrl = useCallback(
    (url: string) => {
      if (!activeSpace) return;
      updateSpaceSettings(activeSpace.id, activeSpace.name, url.trim(), activeSpace.joinSecret ?? '');
    },
    [activeSpace, updateSpaceSettings],
  );

  // Room governance: the owner manages every room; a standard member manages
  // only the one room they created (Room.createdBy). Legacy/default rooms have
  // no stamp → owner-managed only. Mirrors the server's evaluateRoomsUpdate.
  const canManageRoom = useCallback(
    (room: Room): boolean => amOwner || (!!room.createdBy && room.createdBy === userId),
    [amOwner, userId],
  );

  // One seed per connection: once this connection confirms us as owner, restore
  // the server's (possibly restart-emptied) ban list + space lock from our
  // persisted copy. Idempotent server-side (apply-if-absent), so a duplicate or
  // late send is a harmless no-op.
  const seededModerationRef = useRef(false);
  useEffect(() => {
    if (signaling.status !== 'connected') seededModerationRef.current = false;
  }, [signaling.status]);

  // Maintain a continuous space-level WebSocket connection to the signaling server
  useEffect(() => {
    if (currentSpaceId && displayName && userId) {
      signaling.join({
        spaceId: currentSpaceId,
        room: currentRoomId,
        displayName,
        userId,
        rooms,
        status: selfStatus,
        customStatus,
        avatarDataUrl: localAvatarUrl,
        voicePreference: localVoicePreference,
        accentColor: localAccentColor,
        tilePattern: localTilePattern,
        joinSecret: activeSpaceJoinSecret,
        // Minted here on first join to this Space and persisted, so it's
        // available before the socket opens and on every later reconnect.
        identityToken: ensureSpaceIdentityToken(currentSpaceId),
        signalingUrls: signalingEndpoints,
        bannerDataUrl: activeSpace?.bannerDataUrl ?? null,
        uiAccentColor: activeSpace?.uiAccentColor ?? null,
      });
    } else {
      signaling.leave();
    }
    // We only want to re-establish the connection if the space, user, or name changes,
    // or the current space's connection params change. Room movement and status updates
    // are sent dynamically over the active socket.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSpaceId, userId, displayName, signalingEndpointsKey, activeSpaceJoinSecret]);

  // Remember which endpoint actually worked, per Space, so relaunching during an
  // outage starts from it instead of walking a primary already known to be down.
  // Persisted (not written into SpaceInfo.customSignalingUrl — see the settings
  // schema: that field is a connection-effect dep, so writing it here would tear
  // down the mesh on every failover).
  useEffect(() => {
    if (signaling.status === 'connected' && signaling.endpoint && currentSpaceId) {
      store.setLastGoodSignalingUrl(currentSpaceId, signaling.endpoint);
    }
  }, [signaling.status, signaling.endpoint, currentSpaceId]);

  // Listen for space renames + owner/banner/moderation sync from other clients (and our own welcome).
  useEffect(() => {
    // Fires the one-shot moderation seed once a message confirms us as owner
    // on this connection (welcome.ownerId or a subsequent owner-state).
    const maybeSeedModeration = (confirmedOwnerId: string | null): void => {
      if (!currentSpaceId || seededModerationRef.current || !userId || confirmedOwnerId !== userId) return;
      const known = spaces.find((s) => s.id === currentSpaceId);
      signaling.send({
        type: 'seed-moderation',
        bannedUsers: known?.bannedUsers ?? [],
        locked: known?.locked ?? false,
        fallbackUrls: known?.fallbackSignalingUrls ?? [],
      });
      seededModerationRef.current = true;
    };

    const unsubscribe = signaling.subscribe((msg) => {
      if (msg.type === 'space-renamed') {
        const { spaceId, newSpaceName } = msg;
        const existingSpace = spaces.find((s) => s.id === spaceId);
        if (existingSpace) {
          updateSpaceSettings(
            spaceId,
            newSpaceName,
            existingSpace.customSignalingUrl || '',
            existingSpace.joinSecret || ''
          );
        }
      } else if (msg.type === 'owner-state') {
        // A real transfer-in (not our own creation/reclaim confirming) — the
        // locally-known owner wasn't already us.
        if (msg.ownerId === userId && spaces.find((s) => s.id === msg.spaceId)?.ownerId !== userId) {
          if (sfxEnabled && sfxModerationEnabled) playSfx('ownership', sfxVolume);
        }
        updateSpaceOwnerId(msg.spaceId, msg.ownerId);
        if (msg.spaceId === currentSpaceId) maybeSeedModeration(msg.ownerId);
      } else if (msg.type === 'banner-state') {
        updateSpaceBanner(msg.spaceId, msg.bannerDataUrl);
      } else if (msg.type === 'space-ui-accent-state') {
        updateSpaceUiAccent(msg.spaceId, msg.uiAccentColor);
      } else if (msg.type === 'kicked') {
        if (sfxEnabled && sfxModerationEnabled) playSfx('kicked', sfxVolume);
        // Space-scope is terminal and handled in the reducer; room-scope just
        // returns us to the lobby with a notice (the space connection survives).
        if (msg.scope === 'room') {
          leaveRoom();
          setModNotice('You were removed from the room.');
        }
      } else if (msg.type === 'ban-state') {
        if (msg.spaceId === currentSpaceId) {
          updateSpaceModeration(msg.spaceId, { bannedUsers: msg.bannedUsers });
        }
      } else if (msg.type === 'room-lock-state') {
        if (msg.spaceId === currentSpaceId && msg.room === currentRoomId && sfxEnabled && sfxModerationEnabled) {
          playSfx(msg.locked ? 'locked' : 'unlocked', sfxVolume);
        }
      } else if (msg.type === 'space-fallbacks-state') {
        // Persisted by EVERY member, not just the owner: the list has to be on
        // disk before the outage it exists for, since it can't be fetched from
        // the server it replaces.
        if (msg.spaceId === currentSpaceId) {
          updateSpaceModeration(msg.spaceId, { fallbackSignalingUrls: msg.urls });
        }
      } else if (msg.type === 'space-lock-state') {
        if (msg.spaceId === currentSpaceId) {
          updateSpaceModeration(msg.spaceId, { locked: msg.locked });
          if (sfxEnabled && sfxModerationEnabled) playSfx(msg.locked ? 'locked' : 'unlocked', sfxVolume);
        }
      } else if (msg.type === 'welcome' && currentSpaceId) {
        // Fresh space-join only — a same-space room-switch welcome omits these
        // fields entirely, so `!== undefined` (not `?? null`) avoids wiping known
        // owner/banner state on ordinary room switches.
        if (msg.ownerId !== undefined) {
          const knownSpace = spaces.find((s) => s.id === currentSpaceId);
          if (msg.ownerId === null && knownSpace?.ownerId === userId) {
            // The server's ownership record is gone (a restart cleared it) but we
            // are the recorded owner locally — reclaim rather than silently demote
            // to unowned. First-claim-wins is already the trust model and nobody
            // else has claimed it, so this is uncontested.
            signaling.send({ type: 'claim-ownership' });
          } else {
            updateSpaceOwnerId(currentSpaceId, msg.ownerId);
            maybeSeedModeration(msg.ownerId);
          }
        }
        if (msg.bannerDataUrl !== undefined) updateSpaceBanner(currentSpaceId, msg.bannerDataUrl);
        if (msg.uiAccentColor !== undefined) updateSpaceUiAccent(currentSpaceId, msg.uiAccentColor);
        // Same fresh-space-join-only convention: persist the moderation mirror
        // every member carries (what lets a future owner re-seed post-restart).
        if (
          msg.bannedUsers !== undefined ||
          msg.spaceLocked !== undefined ||
          msg.fallbackSignalingUrls !== undefined
        ) {
          updateSpaceModeration(currentSpaceId, {
            ...(msg.bannedUsers !== undefined ? { bannedUsers: msg.bannedUsers } : {}),
            ...(msg.spaceLocked !== undefined ? { locked: msg.spaceLocked } : {}),
            ...(msg.fallbackSignalingUrls !== undefined
              ? { fallbackSignalingUrls: msg.fallbackSignalingUrls }
              : {}),
          });
        }
      }
    });
    return unsubscribe;
  }, [signaling.subscribe, spaces, updateSpaceSettings, updateSpaceOwnerId, updateSpaceBanner, updateSpaceUiAccent, updateSpaceModeration, currentSpaceId, currentRoomId, userId, signaling.send, leaveRoom, setModNotice, sfxEnabled, sfxModerationEnabled, sfxVolume]);

  // One-shot: right after a brand-new space's first successful connection,
  // auto-claim ownership (guaranteed to win — the space is empty at this point).
  useEffect(() => {
    if (signaling.status === 'connected' && pendingOwnerClaimSpaceId && pendingOwnerClaimSpaceId === currentSpaceId) {
      signaling.send({ type: 'claim-ownership' });
      clearPendingOwnerClaim();
    }
  }, [signaling.status, pendingOwnerClaimSpaceId, currentSpaceId, signaling.send, clearPendingOwnerClaim]);

  // Both halves of this client's presence (the enum + the custom status line)
  // live in one hook because they ride one `status-state` message and must
  // never be sent apart. Also owns the local-only expiry auto-clear.
  const {
    selfStatus,
    applyStatus,
    customStatus,
    customStatusExpiresAt,
    recentStatuses,
    applyCustomStatus,
    removeRecentStatus,
    rememberRecents,
    setRememberRecents,
  } = useCustomStatus(signaling.send, signaling.status === 'connected', windowFocused);

  function joinRoom(id: string): void {
    if (!currentSpaceId) return;

    if (id === currentRoomId) {
      // In compact mode the active row is easy to misclick; never leave on click
      // there (the dedicated Leave mini-button handles it). Full view unchanged.
      if (compactMode) return;
      if (Date.now() - lastJoinTimeRef.current < 600) {
        return;
      }
      leaveRoom();
      return;
    }

    // Block joining a locked room (server rejects too, as a backstop — and its
    // reject is terminal like room-full, so the pre-block is the friendly path).
    if (signaling.lockedRooms.includes(id) && !amOwner) {
      setModNotice('That room is locked.');
      return;
    }

    // Block joining a room that's already at capacity (server rejects too, as a backstop).
    const target = rooms.find((r) => r.id === id);
    const occupancy = users.filter((u) => u.roomId === id).length;
    if (target && occupancy >= capacityForType(target.type)) return;

    lastJoinTimeRef.current = Date.now();
    setCurrentRoomId(id);
    mesh.prepareMedia();
    signaling.joinRoom(id);
  }

  function createRoom(label: string, icon: string): void {
    // Belt to the onCreateRoom pre-check's suspenders: one created room per
    // standard member (the server enforces this too and would resync us back).
    if (!amOwner && rooms.some((r) => r.createdBy === userId)) {
      setModNotice('You already manage a room — delete it to create another.');
      setCreateOpen(false);
      return;
    }
    const id = slugify(label);
    const next = rooms.some((r) => r.id === id)
      ? rooms
      : [...rooms, { id, label, icon, type: 'hybrid' as const, ...(userId ? { createdBy: userId } : {}) }];
    updateRooms(next);
    setCreateOpen(false);
    if (signaling.status === 'connected' && currentSpaceId) {
      signaling.send({ type: 'update-rooms', spaceId: currentSpaceId, rooms: next });
    }
    joinRoom(id);
  }

  // Rename is cosmetic — the room `id` (signaling room) and `type` stay stable.
  function renameRoom(id: string, label: string, icon: string): void {
    const next = rooms.map((r) => (r.id === id ? { ...r, label, icon } : r));
    updateRooms(next);
    setRenameTarget(null);
    if (signaling.status === 'connected' && currentSpaceId) {
      signaling.send({ type: 'update-rooms', spaceId: currentSpaceId, rooms: next });
    }
  }

  function removeRoom(id: string): void {
    const next = rooms.filter((r) => r.id !== id);
    updateRooms(next);
    if (signaling.status === 'connected' && currentSpaceId) {
      signaling.send({ type: 'update-rooms', spaceId: currentSpaceId, rooms: next });
    }
    if (id === currentRoomId) leaveRoom();
  }

  async function handleOnboardingSubmit(name: string, val: string, action: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string): Promise<AddSpaceResult> {
    const result = await initFirstSpace(val, action, customSignalingUrl, joinSecret);
    // Only commit the display name once the space is confirmed, so a failed join
    // doesn't leave the wizard in a half-applied state.
    if (result.ok) {
      store.setName(name);
      setDisplayName(name);
    }
    return result;
  }

  function toggleChat(): void {
    setChatOpen((v) => {
      const next = !v;
      store.setChatVisible(next);
      if (next) setChatUnreadCount(0);
      return next;
    });
  }

  function toggleSoundboardPanel(): void {
    setSoundboardPanelOpen((v) => {
      const next = !v;
      store.setSoundboardPanelVisible(next);
      return next;
    });
  }

  function saveName(name: string): void {
    store.setName(name);
    setDisplayName(name);
  }

  function applyNoiseSuppression(on: boolean): void {
    setNoiseSuppression(on);
    store.setNoiseSuppression(on);
    mesh.setNoiseSuppression(on);
  }

  function applyEchoCancellation(on: boolean): void {
    setEchoCancellation(on);
    store.setEchoCancellation(on);
    mesh.setEchoCancellation(on);
  }

  function applyAutoGainControl(on: boolean): void {
    setAutoGainControl(on);
    store.setAutoGainControl(on);
    mesh.setAutoGainControl(on);
  }

  const applyInputDevice = useCallback((id: string) => {
    setInputDeviceId(id);
    store.setInputDeviceId(id);
    mesh.setInputDevice(id);
  }, [mesh.setInputDevice]);

  const applyOutputDevice = useCallback((id: string) => {
    setOutputDeviceId(id);
    store.setOutputDeviceId(id);
  }, []);


  // What the open side panels (chat, soundboard) cost in window width, and how
  // many are open. ONE number drives both modes: main adds it to the dock width
  // in compact, and applies it as a delta to the window in full view. Fully
  // derived — no new persisted flag — so collapsing with a panel open, toggling
  // a panel while compact, and leaving the room all just fall out of it.
  const panelLayout = useMemo(
    () =>
      computePanelLayout({
        inRoom,
        chatOpen,
        chatPanelWidth,
        soundboardOpen: soundboardPanelOpen,
        soundboardPanelWidth,
      }),
    [inRoom, chatOpen, chatPanelWidth, soundboardPanelOpen, soundboardPanelWidth],
  );
  const chatShown = inRoom && chatOpen;
  const soundboardShown = inRoom && soundboardPanelOpen;

  // Compact + panels: docked width, but the side panels stay visible (video
  // grid/stage/control-bar hidden).
  const showCompactPanels = compactMode && panelLayout.count > 0;

  const toWindowPx = useCallback((cssPx: number) => Math.round(cssPx * (uiScale || 1)), [uiScale]);

  // Every divider shifts width between the two things it sits between, and
  // nothing else moves. The room is the elastic column, so a room/panel drag only
  // changes the PANEL — the room absorbs it and the window is never involved. (An
  // earlier revision fed the panel width into the window's reserve, which made
  // dragging one of these move the window's OPPOSITE edge.)
  //
  // Snapshotted on pointerdown, so a drag is measured from where it started
  // rather than accumulating rounding, and the room's headroom is read once.
  const dividerStartRef = useRef({ chat: 0, soundboard: 0, roomWidth: 0 });
  const snapshotDivider = useCallback(() => {
    dividerStartRef.current = {
      chat: chatPanelWidth,
      soundboard: soundboardPanelWidth,
      // The room is whatever the window has left over. Derived rather than
      // measured: no DOM read, and it cannot disagree with what CSS will do.
      roomWidth: window.innerWidth - 280 * sidebarWidthScale - panelLayout.totalPx,
    };
  }, [chatPanelWidth, soundboardPanelWidth, sidebarWidthScale, panelLayout.totalPx]);

  const applyPanelWidth = useCallback((panel: 'chat' | 'soundboard', px: number, commit: boolean) => {
    if (panel === 'chat') {
      setChatPanelWidth(px);
      if (commit) store.setChatPanelWidth(px);
    } else {
      setSoundboardPanelWidth(px);
      if (commit) store.setSoundboardPanelWidth(px);
    }
  }, []);

  /** Divider between the ROOM and a panel: the panel grows inward and the room
   *  gives way. The window never moves. */
  const handleRoomDivider = useCallback(
    (panel: 'chat' | 'soundboard', deltaPx: number, commit: boolean) => {
      const start = dividerStartRef.current;
      applyPanelWidth(
        panel,
        resolveRoomDivider({
          startPanelWidth: panel === 'chat' ? start.chat : start.soundboard,
          deltaPx,
          roomWidth: start.roomWidth,
        }),
        commit,
      );
    },
    [applyPanelWidth],
  );

  /** Divider BETWEEN the two panels: shifts width from one to the other and
   *  conserves their total, so neither the room nor the window moves. */
  const balanceRolesRef = useRef<{ inner: 'chat' | 'soundboard'; outer: 'chat' | 'soundboard' } | null>(null);
  const handleBalanceDivider = useCallback(
    (deltaPx: number, commit: boolean) => {
      const roles = balanceRolesRef.current;
      if (!roles) return;
      const start = dividerStartRef.current;
      // deltaPx arrives oriented as "the OUTER panel grew" — the divider lives on
      // its inner edge — so the inner one (the left of the pair) gives that up.
      const next = resolveBalanceDivider({
        startLeftWidth: start[roles.inner],
        startRightWidth: start[roles.outer],
        deltaPx: -deltaPx,
      });
      applyPanelWidth(roles.inner, next.leftWidth, commit);
      applyPanelWidth(roles.outer, next.rightWidth, commit);
    },
    [applyPanelWidth],
  );

  // In full view EVERY panel divider takes from the room, so resizing one panel
  // never resizes the other — it just slides. The compact dock has no room to
  // pay, so there the seam between the two panels has to shift their balance
  // instead; that is the one place a drag moves two panels at once.
  // The two panels left-to-right whether open or not: the title-bar toggles
  // follow it, and a toggle is there for a closed panel too.
  const panelOrder = useMemo(
    () =>
      orderPanels({
        chatSide: chatPosition,
        soundboardSide: soundboardPosition,
        swapped: swapSidePanels,
      }),
    [chatPosition, soundboardPosition, swapSidePanels],
  );
  // Where the open panels sit, and in what order. `order` is DOM order, which
  // — the room being hidden — is also the compact dock's order.
  const arrangement = useMemo(
    () =>
      arrangePanels({
        chat: { open: chatShown, side: chatPosition },
        soundboard: { open: soundboardShown, side: soundboardPosition },
        swapped: swapSidePanels,
      }),
    [chatShown, chatPosition, soundboardShown, soundboardPosition, swapSidePanels],
  );
  // The panel playing the room's elastic role in the dock: the outermost one.
  const dockOutermost = arrangement.order[arrangement.order.length - 1] ?? null;
  const dockInner = arrangement.order.length > 1 ? arrangement.order[0]! : null;
  balanceRolesRef.current =
    compactMode && dockInner && dockOutermost ? { inner: dockInner, outer: dockOutermost } : null;

  // Unified sidebar width: drives the CSS var everywhere. In full view and
  // compact+chat it's a pure splitter (the sidebar/chat flex split absorbs the
  // change, window width untouched); in plain compact — where the sidebar IS
  // the whole window — it also drives the OS dock width via IPC. Persist on
  // commit only.
  const handleSidebarResize = useCallback(
    (scale: number, commit: boolean) => {
      const clamped = Math.max(1.0, Math.min(2.0, scale));
      setSidebarWidthScale(clamped);
      if (compactMode && !showCompactPanels) {
        window.chickadee?.windowControls?.setWindowWidth?.(Math.round(280 * clamped));
      }
      if (commit) store.setSidebarWidthScale(clamped);
    },
    [compactMode, showCompactPanels],
  );

  // The docked window can also be resized by dragging its OS edge — main pushes
  // the new width here so it lands in the same place an in-app divider drag
  // does. Deliberately does NOT call setWindowWidth back: the window is already
  // that wide, and pushing bounds mid-drag makes the OS resize loop stutter.
  // Same live-update/persist-on-settle split as handleSidebarResize's `commit`.
  // Read through a ref rather than a dep: the subscription is deliberately
  // mount-once, and re-subscribing would clear the pending commit timer below.
  const compactModeRef = useRef(compactMode);
  compactModeRef.current = compactMode;
  // What the dock is currently made of, so the push below can invert it without
  // a DOM read. Through a ref because the subscription is mount-once.
  const dockLayoutRef = useRef<{
    sidebar: number;
    outer: 'chat' | 'soundboard' | null;
    innerWidth: number;
    uiScale: number;
  }>({ sidebar: 280, outer: null, innerWidth: 0, uiScale: 1 });
  dockLayoutRef.current = {
    sidebar: 280 * sidebarWidthScale,
    // The dock's edge resizes its OUTERMOST panel, so what the push has to
    // invert is "everything inside that one".
    outer: dockOutermost,
    innerWidth: dockInner
      ? panelOuterWidth(dockInner === 'chat' ? chatPanelWidth : soundboardPanelWidth)
      : 0,
    uiScale: uiScale || 1,
  };
  const dockWidthCommitRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const unsubscribe = window.chickadee?.windowControls?.onCompactWidthChanged?.((px) => {
      // A width arriving while we're NOT docked isn't a dock width. Independent
      // of main's own guards on purpose: this is the side of the IPC that knows
      // what the width would be used for.
      if (!compactModeRef.current) return;
      const dock = dockLayoutRef.current;
      const cssWidth = px / dock.uiScale; // main speaks window px, CSS speaks CSS px
      if (dockWidthCommitRef.current) clearTimeout(dockWidthCommitRef.current);

      // With a panel docked alongside, the OUTERMOST panel is the elastic one —
      // the dock's edge resizes it, exactly as the window's edge resizes the room
      // in full view. Without one the sidebar IS the dock, so the edge resizes
      // that instead.
      if (dock.outer) {
        const outer = dock.outer;
        const width = resolveDockEdge({
          dockWidth: cssWidth,
          sidebarWidth: dock.sidebar,
          innerPanelsWidth: dock.innerWidth,
        });
        if (outer === 'chat') setChatPanelWidth(width);
        else setSoundboardPanelWidth(width);
        dockWidthCommitRef.current = setTimeout(() => {
          dockWidthCommitRef.current = null;
          if (outer === 'chat') store.setChatPanelWidth(width);
          else store.setSoundboardPanelWidth(width);
        }, 400);
        return;
      }

      const clamped = Math.max(1.0, Math.min(2.0, cssWidth / 280));
      setSidebarWidthScale(clamped);
      dockWidthCommitRef.current = setTimeout(() => {
        dockWidthCommitRef.current = null;
        store.setSidebarWidthScale(clamped);
      }, 400);
    });
    return () => {
      unsubscribe?.();
      if (dockWidthCommitRef.current) clearTimeout(dockWidthCommitRef.current);
    };
  }, []);

  const cycleInputMode = useCallback(() => {
    const order = ['voice', 'ptt'] as const;
    applyInputMode(order[(order.indexOf(inputMode) + 1) % order.length]);
  }, [inputMode, applyInputMode]);

  const toggleCompactMode = useCallback(() => {
    setCompactMode((c) => {
      const next = !c;
      store.setCompactMode(next);
      return next;
    });
  }, []);

  const toggleRoomsSection = useCallback(() => {
    setRoomsSectionCollapsed((c) => {
      const next = !c;
      store.setRoomsSectionCollapsed(next);
      return next;
    });
  }, []);

  // Stage (spotlight) slot: claim/release intent, screen-share auto-claim,
  // take-over prompt, and the reconnect re-claim.
  const { pendingTakeover, cancelTakeover, confirmTakeover, spotlightCamera, unspotlight } =
    useStageSpotlight({
      status: signaling.status,
      selfId: signaling.selfId,
      spotlightHolderId: signaling.spotlightHolderId,
      claimSpotlight: signaling.claimSpotlight,
      releaseSpotlight: signaling.releaseSpotlight,
      subscribe: signaling.subscribe,
      sharingScreen: mesh.sharingScreen,
      cameraEnabled: mesh.cameraEnabled,
      currentRoomId,
      peers: signaling.peers,
    });

  // P2P file transfers to space members (USERS-row send button + drag-drop +
  // accept modal + the floating transfer tray).
  const fileTransfers = useFileTransfers({
    spacePresence: signaling.spacePresence,
    send: signaling.send,
    subscribe: signaling.subscribe,
    iceServers,
    windowFocused,
    onSettled: (status) => {
      if (!sfxEnabled || !sfxTransferEnabled) return;
      if (status === 'done') playSfx('transfer-done', sfxVolume);
      else if (status === 'error') playSfx('transfer-failed', sfxVolume);
    },
  });
  const { sendFilesTo } = fileTransfers;
  const incomingOffer = fileTransfers.incomingOffer;

  // electron-updater bridge (NSIS-installed builds only — no-op on portable/dev).
  const appUpdate = useAppUpdate();

  const soundboardLibrary = useSoundboardLibrary({
    send: signaling.send,
    setSoundboardClips: signaling.setSoundboardClips,
    enabled: soundboardEnabled,
    customEnabled: soundboardCustomEnabled,
  });
  // The only clips this device will serve to a peer, and the only ones a peer
  // may trigger on it beyond what the room advertises: its own, in a currently-
  // shared category. Memoized so both hooks' ref mirrors are stable.
  const activeOwnHashes = useMemo(
    () => new Set(soundboardLibrary.activeOwnClips.map((c) => c.hash)),
    [soundboardLibrary.activeOwnClips],
  );
  const soundboardPlayback = useSoundboardPlayback({
    subscribe: signaling.subscribe,
    send: signaling.send,
    enabled: soundboardEnabled,
    volume: soundboardVolume,
    volumes,
    customEnabled: soundboardCustomEnabled,
    peers: signaling.peers,
    activeOwnHashes,
    selfColor,
    spawnFloat: floatParticles.spawn,
  });
  useSoundboardSync({
    peers: signaling.peers,
    send: signaling.send,
    subscribe: signaling.subscribe,
    iceServers,
    enabled: soundboardEnabled,
    customEnabled: soundboardCustomEnabled,
    activeOwnHashes,
  });

  const [soundboardHotkeys, applySoundboardHotkeys] = usePersistedState(
    store.getSoundboardHotkeys,
    store.setSoundboardHotkeys,
  );
  const [soundboardMidiNotes, applySoundboardMidiNotes] = usePersistedState(
    store.getSoundboardMidiNotes,
    store.setSoundboardMidiNotes,
  );
  const [soundboardHotkeysGlobal, applySoundboardHotkeysGlobal] = usePersistedState(
    store.getSoundboardHotkeysGlobal,
    store.setSoundboardHotkeysGlobal,
  );
  const [soundboardMidiEnabled, applySoundboardMidiEnabled] = usePersistedState(
    store.getSoundboardMidiEnabled,
    store.setSoundboardMidiEnabled,
  );
  const [midiLearnPosition, setMidiLearnPosition] = useState<number | null>(null);

  const soundboardPositions = useSoundboardHotkeys({
    hotkeys: soundboardHotkeys,
    midiNotes: soundboardMidiNotes,
    global: soundboardHotkeysGlobal,
    enabled: soundboardEnabled,
    customEnabled: soundboardCustomEnabled,
    activeOwnClips: soundboardLibrary.activeOwnClips,
    triggerClip: soundboardPlayback.triggerClip,
  });
  const handleMidiLearned = useCallback(
    (position: number, note: number) => {
      applySoundboardMidiNotes(soundboardMidiNotes.map((n, i) => (i === position ? note : n)));
      setMidiLearnPosition(null);
    },
    [applySoundboardMidiNotes, soundboardMidiNotes],
  );
  const midiStatus = useMidiTriggers({
    enabled: soundboardMidiEnabled && soundboardEnabled && soundboardCustomEnabled,
    midiBindings: soundboardPositions.midiBindings,
    triggerPosition: soundboardPositions.triggerPosition,
    learnPosition: midiLearnPosition,
    onLearned: handleMidiLearned,
  });

  // Transient picker per gesture: input.click() must run synchronously inside
  // the user's click for Chromium to open the dialog; no persistent DOM node.
  const handleSendFileTo = useCallback(
    (userId: string) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true; // more than one selection becomes a batch
      input.onchange = () => {
        const files = Array.from(input.files ?? []);
        if (files.length > 0) sendFilesTo(userId, files);
      };
      input.click();
    },
    [sendFilesTo],
  );

  // OS files dropped on a USERS row (FriendRow validates online + Files-drag).
  const handleDropFiles = useCallback(
    (userId: string, files: File[]) => sendFilesTo(userId, files),
    [sendFilesTo],
  );

  // A drop that misses a USERS row must never navigate the window (Electron's
  // default opens the dropped file); main's will-navigate guard is the backstop.
  useEffect(() => {
    const prevent = (e: DragEvent): void => e.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  // "Always accept files from X" checkbox on the incoming prompt; resets per offer.
  const [trustSender, setTrustSender] = useState(false);
  const incomingOfferId = incomingOffer?.transferId ?? null;
  useEffect(() => setTrustSender(false), [incomingOfferId]);
  const handleAcceptIncoming = useCallback(() => {
    if (incomingOffer && trustSender && incomingOffer.fromUserId) {
      handleTrustUser(incomingOffer.fromUserId, incomingOffer.fromName);
    }
    fileTransfers.acceptIncoming();
  }, [incomingOffer, trustSender, handleTrustUser, fileTransfers.acceptIncoming]);

  // Sidebar actions open a real modal (Settings, Create/Rename Room, Space Settings,
  // Create/Join Space) that needs more width than the compact dock strip. Rather than
  // leave compact mode (which would re-show the room + re-decode video behind the
  // modal, and persist the exit), temporarily widen the OS window while any of them is
  // open — the app stays compact and snaps back to the dock on close.
  const overlayNeedsSpace =
    compactMode &&
    (settingsOpen ||
      createOpen ||
      renameTarget != null ||
      spaceSettingsTarget != null ||
      spaceJoin.createSpaceOpen ||
      spaceJoin.joinSpaceOpen ||
      aboutOpen ||
      legalOpen ||
      helpOpen);

  useEffect(() => {
    window.chickadee?.windowControls?.setOverlayExpand?.(overlayNeedsSpace);
  }, [overlayNeedsSpace]);

  // Same rule as the soundboard below: turning chat off closes an open panel
  // rather than only hiding its toggle, and drops a badge counting messages the
  // gate in `useRoomChat` has already stopped delivering.
  useEffect(() => {
    if (chatEnabled) return;
    setChatUnreadCount(0);
    setChatOpen((open) => {
      if (!open) return open;
      store.setChatVisible(false);
      return false;
    });
  }, [chatEnabled]);

  // Turning the soundboard (or just its toggle) off must CLOSE an open panel,
  // not merely hide the button — otherwise the panel is stranded with nothing
  // left to dismiss it.
  useEffect(() => {
    if (soundboardEnabled && soundboardButtonEnabled) return;
    setSoundboardPanelOpen((open) => {
      if (!open) return open;
      store.setSoundboardPanelVisible(false);
      return false;
    });
  }, [soundboardEnabled, soundboardButtonEnabled]);

  // useLayoutEffect, not useEffect: firing in the same commit that toggles
  // .app--compact gives the OS resize a head start on the new layout. It narrows
  // the frame or two where the full-view layout paints at the still-narrow dock
  // width, but can't close it — main's setBounds is another process, async.
  // ONE channel, with the panel COUNT discriminating its two jobs: a changed
  // count means a panel opened or closed and the window must move by that
  // panel's width; an unchanged count means a divider moved, which is pure
  // bookkeeping and must NOT resize.
  useLayoutEffect(() => {
    const wc = window.chickadee?.windowControls;
    if (compactMode) {
      const sidebarWidth = 280 * sidebarWidthScale;
      // The dock is sized from its contents, and only the OUTERMOST panel is
      // elastic — so the range its edge may be dragged through depends on the
      // inner panels' ACTUAL widths, which is why the renderer computes it.
      const bounds = dockOutermost
        ? computeDockBounds({
            sidebarWidth,
            innerPanelsWidth: dockInner
              ? panelOuterWidth(dockInner === 'chat' ? chatPanelWidth : soundboardPanelWidth)
              : 0,
            outermostWidth: dockOutermost === 'chat' ? chatPanelWidth : soundboardPanelWidth,
          })
        : { width: sidebarWidth, min: sidebarWidth, max: sidebarWidth };
      wc?.setCompact?.(true, {
        width: toWindowPx(bounds.width),
        min: toWindowPx(bounds.min),
        max: toWindowPx(bounds.max),
        panelCount: panelLayout.count,
      });
      return;
    }
    // Order matters: leave compact first so main restores the full-view
    // constraints and the bare room width, then account for the panels.
    wc?.setCompact?.(false);
    wc?.setPanels?.(toWindowPx(panelLayout.totalPx), panelLayout.count);
  }, [
    compactMode,
    panelLayout.totalPx,
    panelLayout.count,
    sidebarWidthScale,
    toWindowPx,
    dockOutermost,
    dockInner,
    chatPanelWidth,
    soundboardPanelWidth,
  ]);

  function applyChatTtsEnabled(on: boolean): void {
    setChatTtsEnabled(on);
    store.setChatTtsEnabled(on);
    if (!on) cancelSpeech(); // stop any in-progress speech when disabled
  }

  function applyLaunchOnStartup(on: boolean): void {
    setLaunchOnStartup(on);
    store.setLaunchOnStartup(on);
    void window.chickadee?.setLoginItem?.(on);
  }

  function applyAlwaysOnTop(on: boolean): void {
    setAlwaysOnTop(on);
    store.setAlwaysOnTop(on);
    void window.chickadee?.setAlwaysOnTop?.(on);
  }

  function handleResetWindowPosition(): void {
    window.chickadee?.windowControls?.resetPosition?.();
  }

  // Warm the TTS voice list only when something reads aloud, so the first spoken
  // message resolves the right voice. When off, skip the getVoices() call +
  // voiceschanged listener; re-runs (and warms) if either is toggled on later.
  // initVoices is idempotent. Both consumers must be listed — gating on chat
  // alone silently leaves presence announcements without a resolved voice.
  useEffect(() => {
    if (chatTtsEnabled || presenceTtsEnabled) initVoices();
  }, [chatTtsEnabled, presenceTtsEnabled]);

  // Update Electron badge count when unreadCount or badge setting changes.
  useEffect(() => {
    if (window.chickadee?.setBadge) {
      if (badgeNotificationsEnabled && unreadCount > 0) {
        const dataUrl = generateBadgeOverlay(unreadCount);
        void window.chickadee.setBadge(unreadCount, dataUrl);
      } else {
        void window.chickadee.setBadge(0, null);
      }
    }
  }, [unreadCount, badgeNotificationsEnabled]);

  const toggleDeafen = useCallback(() => {
    setDeafened((d) => {
      const nextDeaf = !d;
      if (store.getSfxEnabled() && store.getSfxDeafenEnabled()) {
        playSfx(nextDeaf ? 'deafen' : 'undeafen', store.getSfxVolume());
      }
      if (signaling.status === 'connected') {
        signaling.send({ type: 'deafen-state', deafened: nextDeaf });
      }
      return nextDeaf;
    });
  }, [signaling.status, signaling.send]);

  const handleToggleMic = useCallback(() => {
    // Flip the persistent mute intent; the baseline gating effect re-derives the
    // transmit gate per mode. Cut transmit immediately on mute so it feels instant.
    setMicMuted((m) => {
      const next = !m;
      if (next) mesh.setMicEnabled(false);
      return next;
    });
  }, [mesh.setMicEnabled]);

  // Acquire mic for test when settings is open, release if not in room when closed.
  useEffect(() => {
    if (settingsOpen) {
      mesh.prepareMedia();
    } else {
      if (!inRoom) {
        mesh.teardown();
      }
    }
  }, [settingsOpen, inRoom, mesh.prepareMedia, mesh.teardown]);

  // Broadcast our deafen state and status to the room (re-announces on join/reconnect).
  useEffect(() => {
    if (signaling.status === 'connected') {
      if (deafened) {
        signaling.send({ type: 'deafen-state', deafened: true });
      }
      // Both halves together — the message carries them as a pair, so
      // re-announcing only the enum would clear our custom status on the room.
      signaling.send({ type: 'status-state', status: selfStatus, customStatus });
    }
  }, [currentRoomId, signaling.status, signaling.send, deafened, selfStatus, customStatus]);

  // Broadcast mute *intent* (not the per-frame VAD/PTT transmit gate) so remote
  // mute icons reflect a deliberate mute and don't flicker as the user talks.
  // Keyed on signaling.status so it re-announces on (re)connect.
  useEffect(() => {
    if (signaling.status === 'connected') {
      signaling.send({ type: 'mic-state', muted: !micButtonOn });
    }
  }, [micButtonOn, signaling.status, signaling.send]);

  // Broadcast our speaking state so peers render the same ripple we show locally.
  useEffect(() => {
    if (signaling.status === 'connected') {
      signaling.send({ type: 'speaking-state', speaking: selfSpeaking });
    }
  }, [selfSpeaking, signaling.status, signaling.send]);

  // Tell the room our video opt-in state: which peers we've joined (subscriptions)
  // and whether we're rendering video (false while docked, so senders pause our
  // subscribed video but keep its audio). Re-announces on (re)connect — keyed on
  // signaling.status — since the server resets us to default.
  useEffect(() => {
    if (signaling.status === 'connected') {
      signaling.send({ type: 'sink-state', subscriptions: videoSubscriptions, wantsVideo: !compactMode });
    }
  }, [videoSubscriptions, compactMode, signaling.status, signaling.send]);

  // Subscriptions are room-scoped: starting in a new room means re-opting-in.
  useEffect(() => {
    setVideoSubscriptions([]);
  }, [currentRoomId]);

  // Chat unread badge is room-scoped too — useRoomChat clears messages on the
  // same dependency, so a stale count can't outlive the room it was earned in.
  useEffect(() => {
    setChatUnreadCount(0);
  }, [currentRoomId]);

  // Drop subscriptions to peers with nothing left to watch (stopped sharing /
  // camera off / left), so `subscribed` flips false and the Watch button
  // reappears when they share again. Also re-broadcasts the trimmed sink-state
  // (the effect above keys on videoSubscriptions), releasing the sender's track.
  useEffect(() => {
    setVideoSubscriptions((prev) => {
      const watchable = new Set(
        signaling.peers.filter((p) => p.screenStreamId || p.cameraOn).map((p) => p.userId),
      );
      const next = prev.filter((uid) => watchable.has(uid));
      return next.length === prev.length ? prev : next;
    });
  }, [signaling.peers]);

  // Keep local rooms in sync with the signaling server's room list for this Space.
  useEffect(() => {
    if (signaling.status === 'connected' && signaling.rooms) {
      updateRooms(signaling.rooms);
    }
  }, [signaling.rooms, signaling.status, updateRooms]);

  // Reset selected room if connection hits a terminal state (closed, room-full, kicked, or error)
  useEffect(() => {
    if (signaling.status === 'room-full' || signaling.status === 'kicked' || signaling.status === 'error' || signaling.status === 'closed') {
      setCurrentRoomId(null);
    }
  }, [signaling.status]);

  // Who is in the room, by STABLE userId — the presence hook's only membership
  // trigger. Deliberately not peer.id: the server reminds session ids on every
  // socket, so a reconnect would read as the whole room leaving and rejoining.
  const roomMembersSignature = useMemo(
    () => signaling.peers.map((p) => p.userId).sort().join(','),
    [signaling.peers],
  );

  const { arrivedUserIds } = usePresenceEvents({
    peers: signaling.peers,
    membersSignature: roomMembersSignature,
    currentRoomId,
    currentRoomName: currentRoom?.label ?? '',
    connected: signaling.status === 'connected',
    windowVisible,
    windowFocused,
    sfxEnabled,
    sfxVolume,
    sfxJoinEnabled: sfxJoinLeaveEnabled,
    sfxLeaveEnabled,
    presenceTtsEnabled,
    presencePulseEnabled,
    presenceNotifyEnabled,
  });

  // Comma-joined ids currently sharing their screen (a '_self' sentinel plus
  // any peer with a live screenStreamId), for the screen-share start/stop cue.
  const sharingScreenIdsStr = useMemo(() => {
    const ids = signaling.peers.filter((p) => p.screenStreamId).map((p) => p.id);
    if (mesh.sharingScreen) ids.push('_self');
    return ids.sort().join(',');
  }, [signaling.peers, mesh.sharingScreen]);

  useSfxEvents({
    sfxEnabled,
    sfxVolume,
    sfxJoinLeaveEnabled,
    sfxLeaveEnabled,
    sfxMuteEnabled,
    sfxTransmitEnabled,
    sfxScreenShareEnabled,
    sfxSpotlightEnabled,
    currentRoomId,
    micEnabled: mesh.micEnabled,
    micButtonOn,
    inputMode,
    inRoom,
    sharingIds: sharingScreenIdsStr,
    spotlightHolderId: signaling.spotlightHolderId,
    spotlightKind: signaling.spotlightKind,
  });

  // The PTT key is a no-op while manually muted — mute is the master switch and
  // must survive a stray key press, not just the mode-change gating effect.
  const onPttStart = useCallback(() => {
    if (micMuted) {
      if (sfxEnabled && sfxMuteEnabled) playSfx('ptt-blocked', sfxVolume);
      return;
    }
    mesh.setMicEnabled(true);
  }, [micMuted, sfxEnabled, sfxMuteEnabled, sfxVolume, mesh.setMicEnabled]);

  const onPttStop = useCallback(() => {
    mesh.setMicEnabled(false);
  }, [mesh.setMicEnabled]);

  const onPttToggle = useCallback(() => {
    if (micMuted) {
      if (sfxEnabled && sfxMuteEnabled) playSfx('ptt-blocked', sfxVolume);
      return;
    }
    mesh.toggleMic();
  }, [micMuted, sfxEnabled, sfxMuteEnabled, sfxVolume, mesh.toggleMic]);

  const onMuteStart = useCallback(() => {
    setMicMuted(true);
    mesh.setMicEnabled(false); // cut transmit immediately; the gating effect reasserts
  }, [mesh.setMicEnabled]);

  const onMuteStop = useCallback(() => {
    setMicMuted(false); // the baseline gating effect re-opens per the current mode
  }, []);

  const onMuteToggle = useCallback(() => {
    handleToggleMic();
  }, [handleToggleMic]);

  useKeybindSync({
    inputMode,
    muted: micMuted,
    pushToTalkKey,
    pttMode,
    muteKey,
    muteMode,
    onPttStart,
    onPttStop,
    onPttToggle,
    onMuteStart,
    onMuteStop,
    onMuteToggle,
    deafenKey,
    deafenMode,
    onDeafenStart: () => { if (!deafened) toggleDeafen(); },
    onDeafenStop: () => { if (deafened) toggleDeafen(); },
    onDeafenToggle: toggleDeafen,
    cameraKey,
    onCameraToggle: () => { mesh.toggleCamera(); },
    screenShareKey,
    onScreenShareToggle: () => {
      mesh.sharingScreen ? mesh.stopScreenShare() : setPickerOpen(true);
    },
    chatPanelKey: chatEnabled ? chatPanelKey : '',
    onChatPanelToggle: toggleChat,
    soundboardPanelKey: soundboardEnabled ? soundboardPanelKey : '',
    onSoundboardPanelToggle: toggleSoundboardPanel,
    ttsToggleKey,
    onTtsToggle: () => applyChatTtsEnabled(!chatTtsEnabled),
    ttsStopKey,
    onTtsStop: cancelSpeech,
    localStream: mesh.localStream,
  });

  // Voice-activation gate (voice mode). Paused while manually muted (micMuted).
  // Reads the pre-gate analyser so it sees the live mic even while muted.
  useVoiceActivation({
    active: inputMode === 'voice' && inRoom && !micMuted,
    threshold: vadThreshold,
    releaseMs: vadReleaseMs,
    analyserNode: mesh.analyserNode,
    setMicEnabled: mesh.setMicEnabled,
  });

  // Audio/video device lists for Settings and the chevron menus.
  const devices = useMediaDevices(inRoom || settingsOpen || menus.inputMenuOpen || menus.outputMenuOpen || menus.videoMenuOpen);

  // Reconciles a selected input device that just vanished back to system
  // default, and retries a previously-failed mic acquisition (a headset
  // replugged after the initial getUserMedia at join failed). prepareMedia() is
  // a no-op once the mic is live, so this can't storm or re-prompt.
  useEffect(() => {
    if (!devices.scanned) return;
    if (inputDeviceId && !devices.inputs.some((d) => d.deviceId === inputDeviceId)) {
      setInputDeviceId('');
      store.setInputDeviceId('');
    }
    if ((inRoom || settingsOpen) && !mesh.localStream) {
      mesh.prepareMedia();
    }
  }, [devices.inputs, devices.scanned, inputDeviceId, inRoom, settingsOpen, mesh.localStream, mesh.prepareMedia]);
  // Optimistic until the first device scan resolves, so the UI doesn't flash
  // "(No camera detected)" / disabled controls before enumerateDevices() returns.
  const hasCamera = !devices.scanned || devices.videoInputs.length > 0;
  // The camera is usable only when a device exists AND the feature is enabled in settings.
  const cameraAvailable = hasCamera;


  useTraySync({ currentRoomLabel: currentRoom?.label ?? null, handleToggleMic, toggleDeafen });

  // A tile/stream is only truly on-screen when the window is visible AND not docked
  // to the sidebar. Drives the incoming-video detach so a docked user stops decoding.
  const mediaVisible = windowVisible && !compactMode;

  // Camera tiles (self + peers), reused in grid and filmstrip layouts.
  const tiles = inRoom && (
    <>
      <ParticipantTile
        displayName={displayName}
        isSelf
        muted={!mesh.micEnabled}
        intentionallyMuted={!micButtonOn}
        cameraOn={mesh.cameraEnabled}
        cameraStream={mesh.localStream}
        cameraVideoId={mesh.localStream?.getVideoTracks()[0]?.id ?? null}
        color={selfColor}
        tilePattern={tilePatternsEnabled ? localTilePattern : 'none'}
        tilePatternMono={tilePatternsEnabled && tilePatternsMonochrome}
        speaking={selfSpeaking}
        deafened={deafened}
        avatarUrl={localAvatarUrl}
        screenSharing={mesh.sharingScreen}
        windowVisible={mediaVisible}
        showSpotlightButton={mesh.cameraEnabled && myStageKind == null}
        onSpotlight={spotlightCamera}
        role={amOwner ? 'owner' : amModerator ? 'moderator' : null}
        statusEmoji={customStatus?.emoji ?? ''}
        statusText={customStatus?.text ?? ''}
      />
      {signaling.peers.map((peer) => {
        const media = mesh.remote[peer.id];
        const subscribed = videoSubscriptions.includes(peer.userId);
        // Re-validated before render for the same reason the accent color is:
        // a Space may point at ANY signaling URL, so wire data is never trusted.
        const peerStatus = resolveCustomStatus(peer.customStatus);
        return (
          <ParticipantTile
            key={peer.id}
            displayName={peer.displayName}
            isSelf={false}
            muted={peer.muted}
            speaking={peer.speaking}
            cameraOn={peer.cameraOn}
            cameraStream={media?.cameraStream ?? null}
            cameraVideoId={media?.cameraVideoId ?? null}
            color={resolveAccentColor(peer.accentColor, peer.userId)}
            tilePattern={tilePatternsEnabled ? peer.tilePattern : 'none'}
            tilePatternMono={tilePatternsEnabled && tilePatternsMonochrome}
            connectionState={media?.connectionState ?? 'new'}
            health={media?.health ?? 'ok'}
            avatarUrl={peer.avatarDataUrl ?? null}
            volume={deafened ? 0 : (volumes[peer.id] ?? 1) * outputVolume}
            peerVolume={volumes[peer.id] ?? 1}
            peerId={peer.id}
            userId={peer.userId}
            onVolumeChange={handleVolumeChange}
            onToggleMute={togglePeerMute}
            deafened={peer.deafened}
            normalize={normalizeVoices}
            screenSharing={!!peer.screenStreamId}
            windowVisible={mediaVisible}
            subscribed={subscribed}
            onJoinVideo={joinVideo}
            onLeaveVideo={leaveVideo}
            role={peer.userId === ownerUserId ? 'owner' : peer.id === signaling.moderatorId ? 'moderator' : null}
            statusEmoji={peerStatus?.emoji ?? ''}
            statusText={peerStatus?.text ?? ''}
            onUserContextMenu={openUserMenu}
            arrived={arrivedUserIds.has(peer.userId)}
          />
        );
      })}
    </>
  );

  // --- Stage (spotlight) derivation: at most ONE large tile per room ---
  // The decision (who's on stage, whether we've opted in, which stream kind) is
  // the pure, unit-tested selectStage; here we only resolve ids back to the live
  // Peer/MediaStream objects. Null source → large "Watch" placeholder.
  const stageSel = selectStage({
    myStageKind,
    spotlightHolderId: signaling.spotlightHolderId,
    spotlightKind: signaling.spotlightKind,
    peers: signaling.peers,
    subscribedUserIds: videoSubscriptions,
  });
  const isSelfStage = stageSel.isSelfStage;
  const theater = stageSel.theater;
  const stagePeer =
    stageSel.stagePeerId != null
      ? signaling.peers.find((p) => p.id === stageSel.stagePeerId) ?? null
      : null;
  const stagePlaceholderColor = stagePeer ? resolveAccentColor(stagePeer.accentColor, stagePeer.userId) : selfColor;
  const stageStream: MediaStream | null =
    stageSel.stageSource === 'local-screen'
      ? mesh.localScreenStream
      : stageSel.stageSource === 'local-camera'
        ? mesh.localStream
        : stageSel.stageSource === 'remote-screen'
          ? (stagePeer ? mesh.remote[stagePeer.id]?.screenStream ?? null : null)
          : stageSel.stageSource === 'remote-camera'
            ? (stagePeer ? mesh.remote[stagePeer.id]?.cameraStream ?? null : null)
            : null;
  const stageName = isSelfStage ? displayName : stagePeer?.displayName ?? '';
  const stageUserId = stagePeer?.userId;
  const stageAvatarUrl = isSelfStage ? localAvatarUrl : stagePeer?.avatarDataUrl ?? null;
  // Screen-share audio gain, independent of voice volume — only meaningful for a
  // remote peer's screen (a spotlighted camera has no separate audio track).
  const isRemoteScreenStage = !isSelfStage && stageSel.stageSource === 'remote-screen';
  const stageScreenAudioLevel = stagePeer ? screenVolumes[stagePeer.id] ?? 1 : 1;
  const stageScreenAudioVolume = deafened ? 0 : stageScreenAudioLevel * outputVolume;

  const fillScreenAvailable = theater && stageStream != null;
  const anyMenuOpen =
    menus.inputMenuOpen ||
    menus.outputMenuOpen ||
    menus.inputModeMenuOpen ||
    menus.videoMenuOpen ||
    menus.reactionMenuOpen;
  const anyOverlayOpen =
    anyMenuOpen ||
    settingsOpen ||
    createOpen ||
    renameTarget != null ||
    spaceSettingsTarget != null ||
    spaceJoin.createSpaceOpen ||
    spaceJoin.joinSpaceOpen ||
    aboutOpen ||
    legalOpen ||
    helpOpen ||
    pendingTakeover != null ||
    incomingOffer != null;
  const fillScreenState = useFillScreen({
    active: fillScreenAvailable && !compactMode,
    suppressHide: anyMenuOpen,
    escapeReserved: anyOverlayOpen,
  });

  const errors = [mesh.micError, mesh.cameraError, mesh.screenError, modNotice].filter(Boolean);
  const showReconnecting = signaling.status === 'reconnecting';
  const showConnError = signaling.status === 'error' && !!signaling.error;

  // Live name/color/avatar per userId, so a rename applies to old messages
  // rather than them keeping a receive-time snapshot forever.
  //
  // Keyed on a SIGNATURE, never on `signaling.peers` identity: that array is
  // rebuilt on every VAD edge, and a new Map identity would bust every memoized
  // message row several times a second. The avatar contributes only its LENGTH —
  // joining a 256 KB data URL per render would cost more than the re-renders it
  // saves, and a collision is cosmetic.
  const chatIdentityKey =
    `${ownerUserId ?? ''}|${signaling.moderatorId ?? ''}|` +
    signaling.peers
      .map((p) => `${p.userId}|${p.displayName}|${p.accentColor}|${p.avatarDataUrl?.length ?? 0}`)
      .join('\0');
  const chatIdentities = useMemo(() => {
    const map = new Map<string, ChatIdentity>();
    for (const p of signaling.peers) {
      const role: 'owner' | 'moderator' | null =
        p.userId === ownerUserId ? 'owner' : p.id === signaling.moderatorId ? 'moderator' : null;
      map.set(p.userId, {
        name: p.displayName,
        color: resolveAccentColor(p.accentColor, p.userId),
        avatarUrl: p.avatarDataUrl ?? null,
        role,
      });
    }
    // Self is never in `peers`, but owns messages in the log.
    const selfRole: 'owner' | 'moderator' | null =
      amOwner ? 'owner' : amModerator ? 'moderator' : null;
    map.set(userId, {
      name: displayName,
      color: selfColor,
      avatarUrl: localAvatarUrl,
      role: selfRole,
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    chatIdentityKey,
    userId,
    displayName,
    selfColor,
    localAvatarUrl,
    ownerUserId,
    signaling.moderatorId,
    amOwner,
    amModerator,
  ]);

  // Names for @-mention autocomplete. Self is excluded — you can't ping yourself.
  const chatMemberNames = useMemo(
    () => signaling.peers.map((p) => p.displayName).filter(Boolean),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chatIdentityKey],
  );

  /**
   * Full view: a divider always takes from the ROOM, so resizing one panel never
   * resizes the other — it just slides. The dock has no room to pay, so its
   * single divider shifts the two panels' balance instead.
   */
  function dividerFor(
    panel: 'chat' | 'soundboard',
  ): ((deltaPx: number, commit: boolean) => void) | undefined {
    if (!compactMode) return (dx, commit) => handleRoomDivider(panel, dx, commit);
    if (dockInner && dockOutermost === panel) return handleBalanceDivider;
    return undefined;
  }

  // One element, rendered on whichever side is configured — the two mount sites
  // used to carry duplicate prop lists that had to be kept in sync by hand.
  const chatPanel =
    chatOpen && inRoom ? (
      <ChatPanel
        messages={chat.messages}
        onSend={chat.sendChat}
        onDeleteLocal={chat.deleteLocal}
        identities={chatIdentities}
        selfName={displayName}
        memberNames={chatMemberNames}
        showAvatars={chatShowAvatars}
        roomId={currentRoomId}
        ownerUserId={ownerUserId}
        chatFontScale={chatFontScale}
        side={chatPosition}
        dividerSide={dividerSideFor({ compact: compactMode, side: chatPosition })}
        panelWidth={chatPanelWidth}
        fillDock={compactMode && dockOutermost === 'chat'}
        onDividerStart={snapshotDivider}
        onDividerDrag={dividerFor('chat')}
      />
    ) : null;

  // Same one-element/one-mount-site shape as chatPanel; `arrangement` decides
  // which side it lands on and in what order.
  const soundboardPanel =
    soundboardPanelOpen && inRoom ? (
      <SoundboardPanel
        ownClips={soundboardLibrary.activeOwnClips}
        ownCategories={soundboardLibrary.categories}
        peers={signaling.peers}
        presetsEnabled={soundboardPresetsEnabled}
        customEnabled={soundboardCustomEnabled}
        peerSoundsEnabled={soundboardShowPeerSounds}
        iconsEnabled={soundboardIconsShown}
        labelsEnabled={soundboardLabelsShown}
        keybindDisplay={soundboardKeybindDisplay}
        hotkeys={soundboardHotkeys}
        selfName={displayName}
        selfAccent={selfColor}
        onTrigger={soundboardPlayback.triggerClip}
        side={soundboardPosition}
        dividerSide={dividerSideFor({ compact: compactMode, side: soundboardPosition })}
        panelWidth={soundboardPanelWidth}
        fillDock={compactMode && dockOutermost === 'soundboard'}
        onDividerStart={snapshotDivider}
        onDividerDrag={dividerFor('soundboard')}
      />
    ) : null;

  return (
    <div
      className={`app${windowFocused ? '' : ' app--unfocused'}${compactMode ? ' app--compact' : ''}${showCompactPanels ? ' app--compact-panels' : ''}${fillScreenState.fillScreen ? ' app--fillscreen' : ''}`}
      style={{ '--sidebar-width-scale': sidebarWidthScale } as React.CSSProperties}
    >
      <TitleBar
        chatToggleVisible={chatEnabled}
        chatOpen={chatOpen}
        chatUnreadCount={chatUnreadCount}
        onToggleChat={toggleChat}
        soundboardOpen={soundboardPanelOpen}
        onToggleSoundboard={toggleSoundboardPanel}
        soundboardToggleVisible={soundboardEnabled && soundboardButtonEnabled}
        soundboardFirst={panelOrder[0] === 'soundboard'}
        inRoom={inRoom}
        compact={compactMode}
        onToggleCompact={toggleCompactMode}
        onOpenAbout={() => setAboutOpen(true)}
        onOpenLegal={() => setLegalOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="app-body">
        {floatParticles.floats.map((f) => (
          <div
            key={f.id}
            className={`float-reaction float-reaction--${f.kind}`}
            style={
              {
                left: `${f.x}%`,
                bottom: `${f.bottom}px`,
                '--fr-rise': `${f.rise}px`,
                '--fr-sway': `${f.sway}px`,
                '--fr-spin': `${f.spin}deg`,
                '--fr-life': `${f.duration}ms`,
                // Notes only — emoji carry their own color, so reactions leave
                // both vars unset and fall through to the CSS defaults.
                ...(f.color ? { '--fr-color': f.color, '--fr-glow': withAlpha(f.color, 44) } : {}),
              } as React.CSSProperties
            }
          >
            <span className="float-reaction__inner">{f.glyph}</span>
          </div>
        ))}

        <Sidebar
          rooms={rooms}
          currentRoomId={currentRoomId}
          onSelectRoom={joinRoom}
          onCreateRoom={() => {
            // One created room per standard member — say so instead of opening
            // a modal whose submit the server would bounce.
            if (!amOwner && rooms.some((r) => r.createdBy === userId)) {
              setModNotice('You already manage a room — delete it to create another.');
              return;
            }
            setCreateOpen(true);
          }}
          onRequestRename={(room) => setRenameTarget(room)}
          onRemoveRoom={removeRoom}
          canManageRoom={canManageRoom}
          myUserId={userId}
          users={users}
          selfName={displayName}
          selfColor={selfColor}
          selfAvatarUrl={localAvatarUrl}
          online={signaling.status === 'connected'}
          onOpenSettings={() => setSettingsOpen(true)}
          spaces={spaces}
          activeSpaceId={currentSpaceId}
          onSelectSpace={switchSpace}
          onCreateSpace={spaceJoin.openCreateSpace}
          onJoinSpace={spaceJoin.openJoinSpace}
          onDeleteSpace={deleteSpace}
          onSpaceSettings={(id) => setSpaceSettingsTarget(id)}
          selfStatus={selfStatus}
          onChangeStatus={applyStatus}
          customStatus={customStatus}
          customStatusExpiresAt={customStatusExpiresAt}
          recentStatuses={recentStatuses}
          onRemoveRecentStatus={removeRecentStatus}
          onApplyCustomStatus={applyCustomStatus}
          roomsCollapsed={roomsSectionCollapsed}
          onToggleRoomsSection={toggleRoomsSection}
          hideSpaceBanner={hideSpaceBanner}
          compact={compactMode}
          compactPanels={showCompactPanels}
          widthScale={sidebarWidthScale}
          onResize={handleSidebarResize}
          micEnabled={micButtonOn}
          hasMic={!!mesh.localStream}
          onToggleMic={handleToggleMic}
          deafened={deafened}
          onToggleDeafen={toggleDeafen}
          inputMode={inputMode}
          onCycleInputMode={cycleInputMode}
          selfSpeaking={selfSpeaking}
          speakingUserIds={speakingUserIds}
          arrivedUserIds={arrivedUserIds}
          mutedUserIds={mutedUserIds}
          onTogglePeerMute={togglePeerMuteByUserId}
          onLeaveRoom={leaveRoom}
          onSendFile={handleSendFileTo}
          onDropFiles={handleDropFiles}
          ownerUserId={ownerUserId}
          moderatorUserId={moderatorUserId}
          amOwner={amOwner}
          amModerator={amModerator}
          lockedRoomIds={signaling.lockedRooms}
          onToggleRoomLock={signaling.status === 'connected' ? toggleRoomLock : undefined}
          spaceLocked={signaling.spaceLocked}
          onToggleSpaceLock={signaling.status === 'connected' ? toggleSpaceLock : undefined}
          onUserContextMenu={openUserMenu}
        />

        <div className="main">

        {inRoom ? (
          <>
            <div className="content-area">
              {arrangement.left.map((id) => (id === 'chat' ? chatPanel : soundboardPanel))}

              {theater ? (
                <div className="presentation">
                  <div className="stage" data-count={1}>
                    {stageStream ? (
                      <ScreenView
                        key={`stage-${signaling.spotlightHolderId}`}
                        displayName={stageName}
                        isSelf={isSelfStage}
                        kind={signaling.spotlightKind ?? 'screen'}
                        stream={stageStream}
                        windowVisible={mediaVisible}
                        watcherNames={isSelfStage ? selfWatchers.map((p) => p.displayName) : undefined}
                        screenAudioVolume={isRemoteScreenStage ? stageScreenAudioVolume : undefined}
                        screenAudioLevel={isRemoteScreenStage ? stageScreenAudioLevel : undefined}
                        onScreenAudioVolumeChange={
                          isRemoteScreenStage && stagePeer
                            ? (v) => handleScreenVolumeChange(stagePeer.id, v)
                            : undefined
                        }
                        onToggleScreenAudioMute={
                          isRemoteScreenStage && stagePeer ? () => toggleScreenMute(stagePeer.id) : undefined
                        }
                        onLeave={!isSelfStage && stageUserId ? () => leaveVideo(stageUserId) : undefined}
                        onUnspotlight={
                          isSelfStage
                            ? signaling.spotlightKind === 'screen'
                              ? mesh.stopScreenShare
                              : unspotlight
                            : undefined
                        }
                        fillScreen={fillScreenState.fillScreen}
                        onToggleFillScreen={fillScreenState.toggleFillScreen}
                      />
                    ) : (
                      <div className="screen stage__placeholder">
                        <div className="stage__placeholder-body">
                          <div className="avatar avatar--lg" style={stageAvatarUrl ? undefined : { background: stagePlaceholderColor, color: contrastInk(stagePlaceholderColor) }}>
                            {stageAvatarUrl ? <img src={stageAvatarUrl} alt={stageName} /> : (stageName.trim().charAt(0).toUpperCase() || '?')}
                          </div>
                          <p>{stageName} is streaming</p>
                          {stageUserId && (
                            <button className="btn btn--primary" onClick={() => joinVideo(stageUserId)}>
                              <Play size={15} strokeWidth={2.5} fill="currentColor" /> Watch
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  <ul className="filmstrip">{tiles}</ul>
                </div>
              ) : (
                <ul className="grid" data-count={Math.min(totalInRoom, currentRoomCap)}>
                  {tiles}
                </ul>
              )}

              {arrangement.right.map((id) => (id === 'chat' ? chatPanel : soundboardPanel))}
            </div>

            <ControlBar
              micEnabled={micButtonOn}
              hasMic={!!mesh.localStream}
              onToggleMic={handleToggleMic}
              onInputMenu={menus.openInputMenu}
              cameraEnabled={mesh.cameraEnabled}
              onToggleCamera={mesh.toggleCamera}
              sharingScreen={mesh.sharingScreen}
              onToggleShare={() => {
                menus.closeVideoMenu();
                menus.closeReactionMenu();
                mesh.sharingScreen ? mesh.stopScreenShare() : setPickerOpen(true);
              }}
              onVideoMenu={menus.openVideoMenu}
              activeVideoMode={activeVideoMode}
              inputMode={inputMode}
              onCycleInputMode={cycleInputMode}
              onInputModeMenu={menus.openInputModeMenu}
              onReactMenu={menus.openReactionMenu}
              reactionsButtonVisible={reactionsEnabled && reactionsButtonEnabled}
              onLeave={leaveRoom}
              deafened={deafened}
              onToggleDeafen={toggleDeafen}
              onOutputMenu={menus.openOutputMenu}
              onMouseEnterReact={menus.cancelReactionCloseTimeout}
              onMouseLeaveReact={menus.startReactionCloseTimeout}
              selfSpeaking={selfSpeaking}
              fillScreen={fillScreenState.fillScreen}
              controlBarVisible={fillScreenState.controlBarVisible}
              onMouseEnterBar={fillScreenState.onMouseEnterBar}
              onMouseLeaveBar={fillScreenState.onMouseLeaveBar}
            />

            {menus.inputMenuOpen && menus.inputMenuAnchor && (
              <AudioDeviceMenu
                mode="input"
                devices={devices.inputs}
                selectedDeviceId={inputDeviceId}
                onSelectDevice={(id) => { setInputDeviceId(id); store.setInputDeviceId(id); }}
                volume={micVolume}
                onChangeVolume={applyMicVolume}
                keybindLabel="Mute/Unmute key"
                keybindValue={muteKey}
                onChangeKeybind={applyMuteKey}
                keybindMode={muteMode}
                onChangeKeybindMode={applyMuteMode}
                onOpenVoiceSettings={() => { menus.closeInputMenu(); setSettingsInitialTab('audio'); setSettingsOpen(true); }}
                onClose={menus.closeInputMenu}
                anchorRect={menus.inputMenuAnchor}
              />
            )}
            {menus.outputMenuOpen && menus.outputMenuAnchor && (
              <AudioDeviceMenu
                mode="output"
                devices={devices.outputs}
                selectedDeviceId={outputDeviceId}
                onSelectDevice={(id) => { setOutputDeviceId(id); store.setOutputDeviceId(id); }}
                volume={outputVolume}
                onChangeVolume={applyOutputVolume}
                keybindLabel="Deafen/Undeafen key"
                keybindValue={deafenKey}
                onChangeKeybind={applyDeafenKey}
                keybindMode={deafenMode}
                onChangeKeybindMode={applyDeafenMode}
                onOpenVoiceSettings={() => { menus.closeOutputMenu(); setSettingsInitialTab('audio'); setSettingsOpen(true); }}
                onClose={menus.closeOutputMenu}
                anchorRect={menus.outputMenuAnchor}
              />
            )}
            {menus.inputModeMenuOpen && menus.inputModeMenuAnchor && (
              <InputModeMenu
                inputMode={inputMode}
                onSwitchMode={applyInputMode}
                pttMode={pttMode}
                onChangePttMode={applyPttMode}
                pushToTalkKey={pushToTalkKey}
                onChangePushToTalkKey={applyPushToTalkKey}
                vadThreshold={vadThreshold}
                onChangeVadThreshold={applyVadThreshold}
                onOpenVoiceSettings={() => { menus.closeInputModeMenu(); setSettingsInitialTab('audio'); setSettingsOpen(true); }}
                onClose={menus.closeInputModeMenu}
                anchorRect={menus.inputModeMenuAnchor}
              />
            )}
            {menus.videoMenuOpen && menus.videoMenuAnchor && (
              <VideoMenu

                cameraResolution={cameraResolution}
                onChangeCameraResolution={applyCameraResolution}
                cameraFramerate={cameraFramerate}
                onChangeCameraFramerate={applyCameraFramerate}
                screenResolution={screenResolution}
                onChangeScreenResolution={applyScreenResolution}
                screenFramerate={screenFramerate}
                onChangeScreenFramerate={applyScreenFramerate}
                onOpenVideoSettings={() => { menus.closeVideoMenu(); setSettingsInitialTab('video'); setSettingsOpen(true); }}
                onClose={menus.closeVideoMenu}
                anchorRect={menus.videoMenuAnchor}
                hasCamera={cameraAvailable}
                activeVideoMode={activeVideoMode}
                onSelectVideoMode={(mode) => {
                  if (mode === 'camera' && !cameraAvailable) {
                    mesh.setCameraError("No camera detected.");
                    menus.closeVideoMenu();
                  } else {
                    setActiveVideoMode(mode);
                  }
                }}
              />
            )}
            {menus.reactionMenuOpen && menus.reactionMenuAnchor && (
              <ReactionPopover
                onReact={chat.react}
                onClose={menus.closeReactionMenu}
                anchorRect={menus.reactionMenuAnchor}
                onMouseEnter={menus.handleReactionPopoverEnter}
                onMouseLeave={menus.startReactionCloseTimeout}
              />
            )}
          </>
        ) : (
          <div className="empty-lounge">
            <div className="empty-lounge__card">
              <Logo size={72} className="empty-lounge__bird" />
              {currentSpaceId ? (
                <>
                  <h2>Pick a room to start</h2>
                  <p>Choose a room from the sidebar — or create your own.</p>
                </>
              ) : (
                <>
                  <h2>Chirp...? Aren't you forgetting something?</h2>
                  <p>Create or join a space to get started.</p>
                  <div className="empty-lounge__actions">
                    <button className="btn btn--primary" onClick={spaceJoin.openCreateSpace}>
                      Create Space
                    </button>
                    <button className="btn btn--ghost" onClick={spaceJoin.openJoinSpace}>
                      Join Space
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {(errors.length > 0 || showReconnecting || showConnError) && (() => {
          const activeToastAnchor =
            (menus.videoMenuOpen && menus.videoMenuAnchor) ||
            (menus.inputMenuOpen && menus.inputMenuAnchor) ||
            (menus.outputMenuOpen && menus.outputMenuAnchor) ||
            (menus.inputModeMenuOpen && menus.inputModeMenuAnchor) ||
            (menus.reactionMenuOpen && menus.reactionMenuAnchor) || null;

          const toastStyle: React.CSSProperties | undefined = activeToastAnchor
            ? { left: `${activeToastAnchor.left + activeToastAnchor.width / 2}px` }
            : undefined;

          return (
            <div className="toasts" style={toastStyle}>
            {showConnError && (
              <div className="toast toast--conn">
                <span>{signaling.error}</span>
                <button type="button" className="btn btn--primary toast__action" onClick={signaling.reconnect}>
                  Reconnect
                </button>
              </div>
            )}
            {showReconnecting && <div className="toast toast--info">Reconnecting…</div>}
            {errors.map((e, i) => (
              <div key={i} className="toast">
                {e}
              </div>
            ))}
          </div>
          );
        })()}
      </div>
      </div>

      {pickerOpen && (
        <Suspense fallback={null}>
          <ScreenSharePicker
            onPick={(id, withAudio) => {
              setPickerOpen(false);
              mesh.startScreenShare(id, withAudio);
            }}
            onClose={() => setPickerOpen(false)}
          />
        </Suspense>
      )}

      {userMenu && signaling.status === 'connected' && (() => {
        // Mirror the server's canModerate matrix so unauthorized users never
        // see the menu (the server would silently no-op anyway).
        const targetIsSelf = userMenu.userId === userId;
        const targetIsOwner = ownerUserId != null && userMenu.userId === ownerUserId;
        const targetPresence = signaling.spacePresence.find((p) => p.peer.userId === userMenu.userId);
        const targetOnline = targetPresence != null && targetPresence.leftAt === undefined;
        const targetInARoom = targetOnline && targetPresence.roomId != null;
        const targetInMyRoom = inRoom && signaling.peers.some((p) => p.userId === userMenu.userId);
        const showKickRoom =
          !targetIsSelf && !targetIsOwner && (amOwner ? targetInARoom : amModerator && targetInMyRoom);
        const showKickSpace = amOwner && !targetIsSelf && targetOnline;
        const showBan = amOwner && !targetIsSelf;
        if (!showKickRoom && !showKickSpace && !showBan) return null;
        return (
          <UserContextMenu
            menu={userMenu}
            showKickRoom={showKickRoom}
            showKickSpace={showKickSpace}
            showBan={showBan}
            onKickFromRoom={kickFromRoom}
            onKickFromSpace={kickFromSpace}
            onBan={banUser}
            onClose={() => setUserMenu(null)}
          />
        );
      })()}

      {pendingTakeover && (
        <Modal title="Stage in use" onClose={cancelTakeover}>
          <p style={{ marginBottom: 'var(--s-4)' }}>
            {pendingTakeover.holderName} is streaming on the stage. Take it over?
          </p>
          <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end' }}>
            <button className="btn btn--ghost" onClick={cancelTakeover}>Cancel</button>
            <button className="btn btn--primary" onClick={confirmTakeover}>Take over</button>
          </div>
        </Modal>
      )}

      {incomingOffer && (
        <Modal title={incomingOffer.files ? 'Incoming files' : 'Incoming file'} onClose={fileTransfers.declineIncoming}>
          <p style={{ marginBottom: incomingOffer.files ? 'var(--s-2)' : 'var(--s-4)' }}>
            {incomingOffer.fromName} wants to send you{' '}
            {incomingOffer.files ? (
              <>
                <strong>{incomingOffer.files.length} files</strong> ({formatBytes(incomingOffer.size)}).
              </>
            ) : (
              <>
                <strong>{incomingOffer.name}</strong> ({formatBytes(incomingOffer.size)}).
              </>
            )}
          </p>
          {incomingOffer.files && (
            <ul className="incoming-files">
              {incomingOffer.files.slice(0, 5).map((f, i) => (
                <li key={i}>
                  <span className="incoming-files__name">{f.name}</span>
                  <span className="incoming-files__size">{formatBytes(f.size)}</span>
                </li>
              ))}
              {incomingOffer.files.length > 5 && (
                <li className="incoming-files__more">+{incomingOffer.files.length - 5} more</li>
              )}
            </ul>
          )}
          {incomingOffer.fromUserId !== '' && (
            <label className="incoming-trust">
              <input
                type="checkbox"
                checked={trustSender}
                onChange={(e) => setTrustSender(e.target.checked)}
              />
              Always accept files from {incomingOffer.fromName}
            </label>
          )}
          <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end' }}>
            <button className="btn btn--ghost" onClick={fileTransfers.declineIncoming}>Decline</button>
            <button className="btn btn--primary" onClick={handleAcceptIncoming}>Accept</button>
          </div>
        </Modal>
      )}

      <TransferTray
        transfers={fileTransfers.transfers}
        onCancel={fileTransfers.cancel}
        onDismiss={fileTransfers.dismiss}
        onShowInFolder={fileTransfers.showInFolder}
      />

      <UpdateCard
        status={appUpdate.status}
        version={appUpdate.version}
        percent={appUpdate.percent}
        error={appUpdate.error}
        onDownload={appUpdate.download}
        onInstall={appUpdate.install}
        onDismiss={appUpdate.dismiss}
      />

      {onboardingNeeded && (
        <Suspense fallback={null}>
          <WelcomeWizard onSubmit={handleOnboardingSubmit} />
        </Suspense>
      )}

      {spaceJoin.createSpaceOpen && (
        <Modal title="Create a Space" onClose={spaceJoin.closeCreateSpace}>
          <div className="field">
            <label className="field-label">Space Name</label>
            <input
              className="welcome__input"
              value={spaceJoin.newSpaceName}
              onChange={(e) => spaceJoin.setNewSpaceName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') spaceJoin.submitCreateSpace();
              }}
              placeholder="e.g. Midnight Lounge"
              autoFocus
              maxLength={32}
            />
          </div>
          <AdvancedConnectionSettings
            customSignalingUrl={spaceJoin.customSignalingUrl}
            setCustomSignalingUrl={spaceJoin.setCustomSignalingUrl}
            joinSecret={spaceJoin.joinSecret}
            setJoinSecret={spaceJoin.setJoinSecret}
            advancedOpen={spaceJoin.advancedOpen}
            setAdvancedOpen={spaceJoin.setAdvancedOpen}
            onEnterKeyDown={spaceJoin.submitCreateSpace}
          />
          <button
            className="btn btn--primary"
            onClick={spaceJoin.submitCreateSpace}
            disabled={!spaceJoin.newSpaceName.trim()}
          >
            Create Space
          </button>
        </Modal>
      )}

      {spaceJoin.joinSpaceOpen && (
        <Modal title="Join a Space" onClose={spaceJoin.closeJoinSpace}>
          <div className="field">
            <label className="field-label">Invite Code / Space ID</label>
            <input
              className="welcome__input"
              value={spaceJoin.inviteCodeInput}
              onChange={(e) => { spaceJoin.setInviteCodeInput(e.target.value); spaceJoin.setJoinError(null); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void spaceJoin.submitJoinSpace();
              }}
              placeholder="e.g. midnight-lounge-7f8a3"
              autoFocus
              disabled={spaceJoin.joinChecking}
            />
          </div>
          {spaceJoin.joinError && <p className="field-error">{spaceJoin.joinError}</p>}
          <AdvancedConnectionSettings
            customSignalingUrl={spaceJoin.customSignalingUrl}
            setCustomSignalingUrl={spaceJoin.setCustomSignalingUrl}
            joinSecret={spaceJoin.joinSecret}
            setJoinSecret={spaceJoin.setJoinSecret}
            advancedOpen={spaceJoin.advancedOpen}
            setAdvancedOpen={spaceJoin.setAdvancedOpen}
            onEnterKeyDown={() => void spaceJoin.submitJoinSpace()}
          />
          <button
            className="btn btn--primary"
            onClick={() => void spaceJoin.submitJoinSpace()}
            disabled={!spaceJoin.inviteCodeInput.trim() || spaceJoin.joinChecking}
          >
            {spaceJoin.joinChecking ? 'Checking…' : 'Join Space'}
          </button>
        </Modal>
      )}

      {(createOpen || renameTarget) && (
        <Suspense fallback={null}>
          {createOpen && (
            <RoomModal
              title="Create a room"
              submitLabel="Create room"
              onSubmit={createRoom}
              onClose={() => setCreateOpen(false)}
            />
          )}
          {renameTarget && (
            <RoomModal
              title="Rename room"
              submitLabel="Save"
              initialLabel={renameTarget.label}
              initialIcon={renameTarget.icon}
              onSubmit={(label, icon) => renameRoom(renameTarget.id, label, icon)}
              onClose={() => setRenameTarget(null)}
            />
          )}
        </Suspense>
      )}
      {aboutOpen && (
        <AboutModal
          onClose={() => setAboutOpen(false)}
          updateStatus={appUpdate.status}
          updateVersion={appUpdate.version}
          updateError={appUpdate.error}
          onCheckForUpdates={appUpdate.check}
        />
      )}
      {legalOpen && <LegalModal onClose={() => setLegalOpen(false)} />}
      {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
      {settingsOpen && (
        <Suspense fallback={null}>
        <SettingsModal
          initialTab={settingsInitialTab}
          hasCamera={hasCamera}
          displayName={displayName}
          onChangeName={saveName}
          signalingStatus={signaling.status}
          signalingEndpoint={signaling.endpoint}
          signalingUsingFallback={signaling.usingFallback}
          spaceFallbackCount={activeSpaceFallbacks.length}
          activeSpaceName={activeSpace?.name ?? ''}
          activeSpaceSignalingUrl={activeSpaceSignalingUrl}
          onChangeActiveSpaceSignalingUrl={setActiveSpaceSignalingUrl}
          noiseSuppression={noiseSuppression}
          onChangeNoiseSuppression={applyNoiseSuppression}
          echoCancellation={echoCancellation}
          onChangeEchoCancellation={applyEchoCancellation}
          autoGainControl={autoGainControl}
          onChangeAutoGainControl={applyAutoGainControl}
          normalizeVoices={normalizeVoices}
          onChangeNormalizeVoices={applyNormalizeVoices}
          inputDevices={devices.inputs}
          outputDevices={devices.outputs}
          inputDeviceId={inputDeviceId}
          onChangeInputDevice={applyInputDevice}
          outputDeviceId={outputDeviceId}
          onChangeOutputDevice={applyOutputDevice}

          inputMode={inputMode}
          onChangeInputMode={applyInputMode}
          vadThreshold={vadThreshold}
          onChangeVadThreshold={applyVadThreshold}
          vadReleaseMs={vadReleaseMs}
          onChangeVadReleaseMs={applyVadReleaseMs}
          theme={theme}
          onChangeTheme={applyTheme}
          uiAccentColor={uiAccentColor}
          onChangeUiAccentColor={handleChangeUiAccent}
          useSpaceUiAccentColor={useSpaceUiAccentColor}
          onChangeUseSpaceUiAccentColor={setUseSpaceUiAccentColorState}
          motionPreference={motionPreference}
          onChangeMotionPreference={applyMotionPreference}
          launchOnStartup={launchOnStartup}
          onChangeLaunchOnStartup={applyLaunchOnStartup}
          closeBehavior={closeBehavior}
          onChangeCloseBehavior={applyCloseBehavior}
          alwaysOnTop={alwaysOnTop}
          onChangeAlwaysOnTop={applyAlwaysOnTop}
          rememberWindowBounds={rememberWindowBounds}
          onChangeRememberWindowBounds={applyRememberWindowBounds}
          onResetWindowPosition={handleResetWindowPosition}
          pushToTalkKey={pushToTalkKey}
          onChangePushToTalkKey={applyPushToTalkKey}
          pttMode={pttMode}
          onChangePttMode={applyPttMode}
          muteKey={muteKey}
          onChangeMuteKey={applyMuteKey}
          muteMode={muteMode}
          onChangeMuteMode={applyMuteMode}
          deafenKey={deafenKey}
          onChangeDeafenKey={applyDeafenKey}
          deafenMode={deafenMode}
          onChangeDeafenMode={applyDeafenMode}
          cameraKey={cameraKey}
          onChangeCameraKey={applyCameraKey}
          screenShareKey={screenShareKey}
          onChangeScreenShareKey={applyScreenShareKey}
          chatPanelKey={chatPanelKey}
          onChangeChatPanelKey={applyChatPanelKey}
          soundboardPanelKey={soundboardPanelKey}
          onChangeSoundboardPanelKey={applySoundboardPanelKey}
          ttsToggleKey={ttsToggleKey}
          onChangeTtsToggleKey={applyTtsToggleKey}
          ttsStopKey={ttsStopKey}
          onChangeTtsStopKey={applyTtsStopKey}
          sfxEnabled={sfxEnabled}
          onChangeSfxEnabled={applySfxEnabled}
          sfxVolume={sfxVolume}
          onChangeSfxVolume={applySfxVolume}
          sfxJoinLeaveEnabled={sfxJoinLeaveEnabled}
          onChangeSfxJoinLeaveEnabled={applySfxJoinLeaveEnabled}
          sfxLeaveEnabled={sfxLeaveEnabled}
          onChangeSfxLeaveEnabled={applySfxLeaveEnabled}
          presenceTtsEnabled={presenceTtsEnabled}
          onChangePresenceTtsEnabled={applyPresenceTtsEnabled}
          presencePulseEnabled={presencePulseEnabled}
          onChangePresencePulseEnabled={applyPresencePulseEnabled}
          presenceNotifyEnabled={presenceNotifyEnabled}
          onChangePresenceNotifyEnabled={applyPresenceNotifyEnabled}
          sfxMuteEnabled={sfxMuteEnabled}
          onChangeSfxMuteEnabled={applySfxMuteEnabled}
          sfxMuteOtherEnabled={sfxMuteOtherEnabled}
          onChangeSfxMuteOtherEnabled={applySfxMuteOtherEnabled}
          sfxTransmitEnabled={sfxTransmitEnabled}
          onChangeSfxTransmitEnabled={applySfxTransmitEnabled}
          sfxChatEnabled={sfxChatEnabled}
          onChangeSfxChatEnabled={applySfxChatEnabled}
          sfxDeafenEnabled={sfxDeafenEnabled}
          onChangeSfxDeafenEnabled={applySfxDeafenEnabled}
          sfxModerationEnabled={sfxModerationEnabled}
          onChangeSfxModerationEnabled={applySfxModerationEnabled}
          sfxSpotlightEnabled={sfxSpotlightEnabled}
          onChangeSfxSpotlightEnabled={applySfxSpotlightEnabled}
          sfxScreenShareEnabled={sfxScreenShareEnabled}
          onChangeSfxScreenShareEnabled={applySfxScreenShareEnabled}
          sfxTransferEnabled={sfxTransferEnabled}
          onChangeSfxTransferEnabled={applySfxTransferEnabled}
          sfxConnectionEnabled={sfxConnectionEnabled}
          onChangeSfxConnectionEnabled={applySfxConnectionEnabled}
          customSfxSlots={customSfxSlots}
          customSfxBusySlot={customSfxBusySlot}
          customSfxError={customSfxError}
          onChooseCustomSfx={chooseCustomSfxFile}
          onResetCustomSfx={resetCustomSfxSlot}
          onPreviewCustomSfx={(slot) => previewCustomSfxSlot(slot, sfxVolume)}
          badgeNotificationsEnabled={badgeNotificationsEnabled}
          onChangeBadgeNotificationsEnabled={applyBadgeNotificationsEnabled}
          autoAcceptEnabled={autoAcceptEnabled}
          onChangeAutoAcceptEnabled={applyAutoAcceptEnabled}
          autoAcceptUsers={autoAcceptUsers}
          onRemoveTrustedUser={handleRemoveTrustedUser}
          soundboardEnabled={soundboardEnabled}
          onChangeSoundboardEnabled={applySoundboardEnabled}
          soundboardVolume={soundboardVolume}
          onChangeSoundboardVolume={applySoundboardVolume}
          soundboardButtonEnabled={soundboardButtonEnabled}
          onChangeSoundboardButtonEnabled={applySoundboardButtonEnabled}
          soundboardPresetsEnabled={soundboardPresetsEnabled}
          onChangeSoundboardPresetsEnabled={applySoundboardPresetsEnabled}
          soundboardCustomEnabled={soundboardCustomEnabled}
          onChangeSoundboardCustomEnabled={applySoundboardCustomEnabled}
          soundboardShowPeerSounds={soundboardShowPeerSounds}
          onChangeSoundboardShowPeerSounds={applySoundboardShowPeerSounds}
          soundboardIconsEnabled={soundboardIconsShown}
          onChangeSoundboardIconsEnabled={applySoundboardIconsEnabled}
          soundboardLabelsEnabled={soundboardLabelsShown}
          onChangeSoundboardLabelsEnabled={applySoundboardLabelsEnabled}
          soundboardKeybindDisplay={soundboardKeybindDisplay}
          onChangeSoundboardKeybindDisplay={applySoundboardKeybindDisplay}
          soundboardOwnClips={soundboardLibrary.ownClips}
          soundboardCategories={soundboardLibrary.categories}
          soundboardStats={soundboardLibrary.stats}
          onAddSoundboardFiles={soundboardLibrary.addFiles}
          onAddSoundboardFilesFromPaths={soundboardLibrary.addFilesFromPaths}
          isAddingSoundboardFiles={soundboardLibrary.isAddingFiles}
          onRemoveSoundboardClip={soundboardLibrary.removeClip}
          soundboardAddError={soundboardLibrary.addError}
          onCreateSoundboardCategory={soundboardLibrary.createCategory}
          onRenameSoundboardCategory={soundboardLibrary.renameCategory}
          onDeleteSoundboardCategory={soundboardLibrary.deleteCategory}
          onSetSoundboardCategoryShared={soundboardLibrary.setCategoryShared}
          onMoveSoundboardClip={soundboardLibrary.moveClip}
          onReorderSoundboardCategory={soundboardLibrary.reorderCategory}
          soundboardHotkeys={soundboardHotkeys}
          onChangeSoundboardHotkeys={applySoundboardHotkeys}
          soundboardMidiNotes={soundboardMidiNotes}
          onChangeSoundboardMidiNotes={applySoundboardMidiNotes}
          soundboardHotkeysGlobal={soundboardHotkeysGlobal}
          onChangeSoundboardHotkeysGlobal={applySoundboardHotkeysGlobal}
          soundboardMidiEnabled={soundboardMidiEnabled}
          onChangeSoundboardMidiEnabled={applySoundboardMidiEnabled}
          midiAvailable={midiStatus.available}
          midiDeviceCount={midiStatus.deviceCount}
          midiLearnPosition={midiLearnPosition}
          onChangeMidiLearnPosition={setMidiLearnPosition}
          soundboardActiveOwnClips={soundboardLibrary.activeOwnClips}
          onRenameSoundboardClip={soundboardLibrary.renameClip}
          onSetSoundboardClipIcon={soundboardLibrary.setClipIcon}
          onSetSoundboardClipColor={soundboardLibrary.setClipColor}
          soundboardActionError={soundboardLibrary.actionError}
          micVolume={micVolume}
          onChangeMicVolume={applyMicVolume}
          outputVolume={outputVolume}
          onChangeOutputVolume={applyOutputVolume}

          cameraResolution={cameraResolution}
          onChangeCameraResolution={applyCameraResolution}
          cameraFramerate={cameraFramerate}
          onChangeCameraFramerate={applyCameraFramerate}
          screenResolution={screenResolution}
          onChangeScreenResolution={applyScreenResolution}
          screenFramerate={screenFramerate}
          onChangeScreenFramerate={applyScreenFramerate}
          videoQuality={videoQuality}
          onChangeVideoQuality={applyVideoQuality}
          uploadBudgetMbps={uploadBudgetMbps}
          onChangeUploadBudgetMbps={applyUploadBudgetMbps}
          audioQuality={audioQuality}
          onChangeAudioQuality={applyAudioQuality}
          uiScale={uiScale}
          onChangeUiScale={applyUiScale}
          hideSpaceBanner={hideSpaceBanner}
          onChangeHideSpaceBanner={applyHideSpaceBanner}
          tilePatternsEnabled={tilePatternsEnabled}
          onChangeTilePatternsEnabled={applyTilePatternsEnabled}
          tilePatternsMonochrome={tilePatternsMonochrome}
          onChangeTilePatternsMonochrome={applyTilePatternsMonochrome}
          chatFontScale={chatFontScale}
          onChangeChatFontScale={applyChatFontScale}
          chatPosition={chatPosition}
          soundboardPosition={soundboardPosition}
          onChangeSoundboardPosition={applySoundboardPosition}
          swapSidePanels={swapSidePanels}
          onChangeSwapSidePanels={applySwapSidePanels}
          onChangeChatPosition={applyChatPosition}
          chatShowAvatars={chatShowAvatars}
          onChangeChatShowAvatars={applyChatShowAvatars}
          chatEnabled={chatEnabled}
          onChangeChatEnabled={applyChatEnabled}
          chatHistoryPersist={chatHistoryPersist}
          onChangeChatHistoryPersist={(on) => { applyChatHistoryPersist(on); if (!on) clearChatView(); }}
          onClearChatHistory={clearChatView}
          sidebarWidthScale={sidebarWidthScale}
          onChangeSidebarWidthScale={(s) => handleSidebarResize(s, true)}
          chatTtsEnabled={chatTtsEnabled}
          onChangeChatTtsEnabled={applyChatTtsEnabled}
          chatTtsSpeakName={chatTtsSpeakName}
          onChangeChatTtsSpeakName={applyChatTtsSpeakName}
          chatTtsSpeakOwnMessages={chatTtsSpeakOwnMessages}
          onChangeChatTtsSpeakOwnMessages={applyChatTtsSpeakOwnMessages}
          chatTtsSpeakWhenFocused={chatTtsSpeakWhenFocused}
          onChangeChatTtsSpeakWhenFocused={applyChatTtsSpeakWhenFocused}
          reactionsEnabled={reactionsEnabled}
          onChangeReactionsEnabled={applyReactionsEnabled}
          reactionsButtonEnabled={reactionsButtonEnabled}
          onChangeReactionsButtonEnabled={applyReactionsButtonEnabled}
          voicePreference={localVoicePreference}
          onChangeVoicePreference={applyVoicePreference}
          analyserNode={mesh.analyserNode}
          onClose={() => { setSettingsOpen(false); setSettingsInitialTab('profile'); }}
          avatarDataUrl={localAvatarUrl}
          selfColor={selfColor}
          onChangeAvatar={handleSaveAvatar}
          accentColor={localAccentColor}
          onChangeAccent={handleSaveAccent}
          tilePattern={localTilePattern}
          onChangeTilePattern={handleSaveTilePattern}
          customStatus={customStatus}
          customStatusExpiresAt={customStatusExpiresAt}
          recentStatuses={recentStatuses}
          onRemoveRecentStatus={removeRecentStatus}
          onApplyCustomStatus={applyCustomStatus}
          rememberRecentStatuses={rememberRecents}
          onChangeRememberRecentStatuses={setRememberRecents}
        />
        </Suspense>
      )}

      {spaceSettingsTarget && (() => {
        const space = spaces.find((s) => s.id === spaceSettingsTarget);
        if (!space) return null;
        // Moderation actions ride the live socket, so they're only actionable for
        // the space we're currently connected to (same live-only rule as set-banner).
        const isLive = spaceSettingsTarget === currentSpaceId && signaling.status === 'connected';
        const onlineMembers = isLive
          ? signaling.spacePresence
              .filter((p) => p.leftAt === undefined && p.peer.userId !== userId)
              .map((p) => ({ userId: p.peer.userId, name: p.peer.displayName }))
          : [];
        return (
          <Suspense fallback={null}>
          <SpaceSettingsModal
            space={space}
            myUserId={userId}
            onSaveBanner={handleSaveBanner}
            onSaveUiAccent={handleSaveSpaceUiAccent}
            onClaimOwnership={handleClaimOwnership}
            isLive={isLive}
            spaceLocked={isLive ? signaling.spaceLocked : space.locked ?? false}
            onToggleSpaceLock={toggleSpaceLock}
            onlineMembers={onlineMembers}
            onTransferOwnership={transferOwnership}
            onUnban={unbanUser}
            fallbackSignalingUrls={
              // Prefer the live socket's copy while connected (it reflects an
              // edit the instant the server echoes it); fall back to the
              // persisted mirror for a Space we aren't currently connected to.
              isLive ? signaling.spaceFallbackUrls : space.fallbackSignalingUrls ?? []
            }
            onSaveFallbacks={saveSpaceFallbacks}
            onSave={(name, url, secret) => {
              const oldSpaceId = spaceSettingsTarget;
              const isRename = space.name.trim().toLowerCase() !== name.trim().toLowerCase();

              if (isRename && signaling.status === 'connected' && oldSpaceId === currentSpaceId) {
                signaling.send({
                  type: 'rename-space',
                  spaceId: oldSpaceId,
                  newSpaceName: name.trim()
                });
              }
              updateSpaceSettings(oldSpaceId, name, url, secret);
              setSpaceSettingsTarget(null);
            }}
            onClose={() => setSpaceSettingsTarget(null)}
          />
          </Suspense>
        );
      })()}
    </div>
  );
}
