import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Play } from 'lucide-react';
import {
  DEFAULT_ICE_SERVERS,
  MAX_PEERS_HYBRID,
  freshEndpointPreference,
  resolveEndpoints,
  roomCapacity,
  sanitizeRoomFeatures,
  sanitizeUiAccentColor,
  type ChatImageMeta,
  type ChatImageMime,
  type Room,
  type RoomFeature,
} from '@chickadee/shared';
import { useAutoIdle } from './hooks/useAutoIdle';
import { useSignaling } from './hooks/useSignaling';
import { usePeerMesh } from './hooks/usePeerMesh';
import { useRoomChat } from './hooks/useRoomChat';
import { useChatPersistence } from './hooks/useChatPersistence';
import { useChatImages } from './hooks/useChatImages';
import { useAutoClearError } from './hooks/useAutoClearError';
import { useFloatParticles } from './hooks/useFloatParticles';
import { useSpacePresence } from './hooks/useSpacePresence';
import { useCustomStatus } from './hooks/useCustomStatus';
import { useSetting } from './hooks/useSetting';
import {
  normalizeGroupHotkeys,
  normalizeGroupMidiNotes,
  normalizeHotkeys,
  normalizeMidiNotes,
  normalizePositionColors,
} from './lib/soundboardPositions';
import { gateKeybindNotes, normalizeKeybindMidiNotes, resolveNoteBindings } from './lib/midiBindings';
import { groupId, type KeybindSettingKey } from './lib/keybindConflicts';
import { useSpaces, type AddSpaceResult } from './hooks/useSpaces';
import { useSpaceSync } from './hooks/useSpaceSync';
import { useControlBarMenus } from './hooks/useControlBarMenus';
import { useModerationActions } from './hooks/useModerationActions';
import { usePanelLayout } from './hooks/usePanelLayout';
import { useProfileActions } from './hooks/useProfileActions';
import { useFileTransferGlue } from './hooks/useFileTransferGlue';
import { useKeybindSync } from './hooks/useKeybindSync';
import { useVoiceActivation } from './hooks/useVoiceActivation';
import { useMediaDevices } from './hooks/useMediaDevices';
import { useSfxEvents } from './hooks/useSfxEvents';
import { usePresenceEvents } from './hooks/usePresenceEvents';
import { useCustomSfx } from './hooks/useCustomSfx';
import { useTraySync } from './hooks/useTraySync';
import { usePeerVolumes, usePeerScreenVolumes } from './hooks/usePeerVolumes';
import { useStageSpotlight } from './hooks/useStageSpotlight';
import { useFileTransfers } from './hooks/useFileTransfers';
import { useSharedFolderStatus } from './hooks/useSharedFolderStatus';
import { useAppUpdate } from './hooks/useAppUpdate';
import { useSoundboardLibrary } from './hooks/useSoundboardLibrary';
import { useSoundboardPlayback } from './hooks/useSoundboardPlayback';
import { useSoundboardSync } from './hooks/useSoundboardSync';
import { useWindowFocus } from './hooks/useWindowFocus';
import { useFillScreen } from './hooks/useFillScreen';
import { isTextEntryTarget } from './lib/soundboardPositions';
import { selectStage } from './lib/stageSelection';
import { DEFAULT_UI_ACCENT, contrastInk, resolveAccentColor, resolveOnAccent, withAlpha } from './lib/userColors';
import { resolveCustomStatus } from './lib/customStatus';
import { setOutputSink } from './lib/audioContext';
import { dividerSideFor } from './lib/sidePanels';
import { readSetting, store, writeSetting } from './lib/settings';
import { useSoundboardHotkeys } from './hooks/useSoundboardHotkeys';
import { useMidiTriggers } from './hooks/useMidiTriggers';
import { Sidebar } from './components/Sidebar';
import type { RoomRefusal } from './components/sidebar/RoomRow';
import { SidebarLive } from './components/sidebar/SidebarLive';
import { TitleBar } from './components/TitleBar';
import { ControlBar } from './components/ControlBar';
import { ParticipantTile } from './components/ParticipantTile';
import { ScreenView } from './components/ScreenView';
import { ChatPanel } from './components/ChatPanel';
import { SoundboardPanel, type SoundboardBlock } from './components/SoundboardPanel';
import type { ChatIdentity, ChatMessage } from './lib/chatTypes';
import { TransferTray } from './components/TransferTray';
import { UpdateCard } from './components/UpdateCard';
import { formatBytes } from './webrtc/fileTransferPolicy';
import { ReactionPopover } from './components/ReactionPopover';
import { UserContextMenu } from './components/UserContextMenu';
import { AudioDeviceMenu } from './components/AudioDeviceMenu';
import { InputModeMenu } from './components/InputModeMenu';
import { VideoMenu } from './components/VideoMenu';
import { Logo } from './components/Logo';
import { generateBadgeOverlay } from './lib/trayIcon';
import { Modal } from './components/Modal';
import { playCue } from './lib/sfx';

/**
 * What an overlay needs from the compact dock, in CSS px: the panel's own width
 * plus `.backdrop--scrim`'s gutter on both sides. Mirrors styles.css — grep
 * `.modal-panel` / `.settings-panel` if either max-width moves.
 */
const SCRIM_GUTTER_PX = 24;
const MODAL_EXPAND_WIDTH = 420 + 2 * SCRIM_GUTTER_PX;
const WIDE_MODAL_EXPAND_WIDTH = 780 + 2 * SCRIM_GUTTER_PX;
/** The settings panel is 940px and goes full-bleed below a 900px viewport; this clears both. */
const SETTINGS_EXPAND_WIDTH = 960;

// Heavy, conditionally-mounted modals are code-split so their JS isn't parsed at
// cold start — each chunk loads the first time the modal opens. Named exports are
// adapted to the default-export shape React.lazy expects. Render sites are wrapped
// in <Suspense fallback={null}> (a modal popping in a frame late is imperceptible).
const ScreenSharePicker = lazy(() =>
  import('./components/ScreenSharePicker').then((m) => ({ default: m.ScreenSharePicker })),
);
const SpaceSetupModal = lazy(() =>
  import('./components/SpaceSetupModal').then((m) => ({ default: m.SpaceSetupModal })),
);
const RoomModal = lazy(() => import('./components/RoomModal').then((m) => ({ default: m.RoomModal })));
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal })),
);
const SpaceSettingsModal = lazy(() =>
  import('./components/SpaceSettingsModal').then((m) => ({ default: m.SpaceSettingsModal })),
);
const RoomSettingsModal = lazy(() =>
  import('./components/RoomSettingsModal').then((m) => ({ default: m.RoomSettingsModal })),
);
const SharedFolderBrowser = lazy(() =>
  import('./components/SharedFolderBrowser').then((m) => ({ default: m.SharedFolderBrowser })),
);
import { AboutModal } from './components/AboutModal';
import { LegalModal } from './components/LegalModal';
import { HelpModal } from './components/HelpModal';
import { speakChatMessage, cancelSpeech } from './lib/tts';
import { notify } from './lib/notify';
import { setTransferInRoom } from './lib/transferLimits';
import { audienceFor, trustedViewerIds } from './lib/sharedFolderPolicy';
import { shouldSpeakChatMessage } from './lib/ttsTriggers';
import { initVoices } from './lib/voices';

/** Stable empty list, so a Space with no backups configured doesn't remint an
 *  array identity every render and churn the endpoint memo. */
const EMPTY_FALLBACKS: string[] = [];

// Module scope keeps it identity-stable: it is threaded into per-tile callbacks
// that must not churn. usePeerScreenVolumes deliberately takes no cue.
const playMuteOtherCue = (): void => void playCue('mute-other');

function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'room';
}

/** What a bindable action does; `start`/`stop` only for the actions with a Hold mode. */
interface KeybindAction {
  toggle: () => void;
  start?: () => void;
  stop?: () => void;
}

export function App(): React.JSX.Element {
  const iceServers = useMemo(() => window.chickadee?.iceServers ?? DEFAULT_ICE_SERVERS, []);
  const signaling = useSignaling();
  // Media-constraint settings with side effects (mesh.*) keep explicit apply handlers below;
  const [noiseSuppression, setNoiseSuppression] = useSetting('noiseSuppression');
  const [echoCancellation, setEchoCancellation] = useSetting('echoCancellation');
  const [autoGainControl, setAutoGainControl] = useSetting('autoGainControl');
  const [normalizeVoices] = useSetting('normalizeVoices');
  const [autoAcceptUsers] = useSetting('autoAcceptUsers');
  const [incomingFiles] = useSetting('incomingFiles');
  const [inputDeviceId, setInputDeviceId] = useSetting('inputDeviceId');
  const [cameraDeviceId, setCameraDeviceId] = useSetting('cameraDeviceId');
  const [outputDeviceId, setOutputDeviceId] = useSetting('outputDeviceId');
  const [micVolume, applyMicVolume] = useSetting('micVolume');
  const [outputVolume, applyOutputVolume] = useSetting('outputVolume');

  const [cameraResolution] = useSetting('cameraResolution');
  const [cameraFramerate] = useSetting('cameraFramerate');
  const [screenResolution] = useSetting('screenResolution');
  const [screenFramerate] = useSetting('screenFramerate');
  const [videoQuality] = useSetting('videoQuality');
  const [audioQuality] = useSetting('audioQuality');
  const [uploadBudgetMbps] = useSetting('uploadBudgetMbps');
  const {
    localAvatarUrl,
    localVoicePreference,
    localAccentColor,
    handleSaveAvatar,
    applyVoicePreference,
    handleSaveAccent,
  } = useProfileActions({ status: signaling.status, send: signaling.send });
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
  const { customSfxSlots, customSfxBusySlot, customSfxError, chooseFile: chooseCustomSfxFile, resetSlot: resetCustomSfxSlot, previewSlot: previewCustomSfxSlot } = useCustomSfx();
  const onLinkHealthChange = useCallback((_peerId: string, health: 'ok' | 'recovering' | 'failed') => {
    if (health === 'recovering') playCue('connection-warn');
    else if (health === 'failed') playCue('connection-lost');
    else playCue('connection-restored');
  }, []);
  const mesh = usePeerMesh(signaling, {
    iceServers,
    // A fresh object each render is fine: usePeerMesh memoises on a value
    // signature, so only an actual settings change re-derives the profile.
    media: {
      noiseSuppression, echoCancellation, autoGainControl, inputDeviceId, micVolume,
      cameraDeviceId, cameraResolution, cameraFramerate, screenResolution, screenFramerate,
      videoQuality, audioQuality,
      stageKind: myStageKind, stageWatcherCount: selfWatcherCount, uploadBudgetBps,
    },
    identity: {
      userId,
      avatarDataUrl: localAvatarUrl,
      voicePreference: localVoicePreference,
      accentColor: localAccentColor,
    },
    onHealthChange: onLinkHealthChange,
    onInputDeviceStale: () => {
      // The selected input device vanished (unplugged, OS default-device swap)
      // and the mic fell back to the system default — clear the now-stale
      // persisted choice so future attempts don't keep re-pinning a dead id.
      setInputDeviceId('');
    },
    onCameraDeviceStale: () => setCameraDeviceId(''),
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
    updateRooms,
    updateSpaceSettings,
    updateSpaceBanner,
    updateSpaceUiAccent,
    updateSpaceOwnerId,
    updateSpaceModeration,
    setPendingSpaceName,
    ensureSpaceIdentityToken,
    importSpaces,
  } = useSpaces(leaveRoom, signaling.verifySpace, userId);
  // Which half `SpaceSetupModal` opens on, or null for closed. Onboarding mounts
  // the same dialog off `onboardingNeeded` instead.
  const [spaceSetup, setSpaceSetup] = useState<'create' | 'join' | null>(null);

  // Chat off wins over a remembered-open panel at launch: the effect below would
  // close it a frame later anyway, after the window had already been widened for it.
  const [chatOpen, setChatOpen] = useState(() => store.getChatVisible() && store.getChatEnabled());
  const [compactMode, setCompactMode] = useState(() => store.getCompactMode());
  const [soundboardPanelOpen, setSoundboardPanelOpen] = useState(() => store.getSoundboardPanelVisible());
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
  const [roomSettingsTarget, setRoomSettingsTarget] = useState<string | null>(null);
  const [spaceSettingsTarget, setSpaceSettingsTarget] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [inputMode, applyInputMode] = useSetting('inputMode');
  const [vadThreshold, applyVadThreshold] = useSetting('vadThreshold');
  const [vadReleaseMs, applyVadReleaseMs] = useSetting('vadReleaseMs');
  // Persistent mute intent — a single master switch that survives input-mode
  // switches (open/voice/PTT). The mic gate (mesh.micEnabled) is forced off while
  // muted, regardless of mode; modes only manage the gate when unmuted.
  // Seeded once from the preference; a live useSetting binding would fight every toggle.
  const [micMuted, setMicMuted] = useState(() => readSetting('startMuted'));
  const [pushToTalkKey, applyPushToTalkKey] = useSetting('pushToTalkKey');
  const [pttMode, applyPttMode] = useSetting('pttMode');
  const [pttReleaseMs] = useSetting('pttReleaseMs');
  const [muteKey, applyMuteKey] = useSetting('muteKey');
  const [muteMode, applyMuteMode] = useSetting('muteMode');
  const [deafenKey, applyDeafenKey] = useSetting('deafenKey');
  const [deafenMode, applyDeafenMode] = useSetting('deafenMode');
  const [cameraKey] = useSetting('cameraKey');
  const [screenShareKey] = useSetting('screenShareKey');
  const [chatPanelKey] = useSetting('chatPanelKey');
  const [soundboardPanelKey] = useSetting('soundboardPanelKey');
  const [ttsToggleKey] = useSetting('ttsToggleKey');
  const [ttsStopKey] = useSetting('ttsStopKey');
  const [leaveRoomKey] = useSetting('leaveRoomKey');
  const [compactModeKey] = useSetting('compactModeKey');

  // Per-peer volume + click-to-silence (silence = volume 0, persisted by userId).
  const { volumes, handleVolumeChange, togglePeerMute, togglePeerMuteByUserId, mutedUserIds, resetAll: resetPeerVolumes } =
    usePeerVolumes(signaling.peers, playMuteOtherCue);

  // Per-peer screen-share audio volume + click-to-silence — fully independent
  // of voice volume above (own persisted store, own live state).
  const {
    volumes: screenVolumes,
    handleVolumeChange: handleScreenVolumeChange,
    togglePeerMute: toggleScreenMute,
    resetAll: resetPeerScreenVolumes,
  } = usePeerScreenVolumes(signaling.peers);

  // Output device is a single global property of the shared audio context (all
  // playback funnels through it), so set the sink once here — not per-peer tile.
  useEffect(() => {
    setOutputSink(outputDeviceId ?? '');
  }, [outputDeviceId]);

  // Control-bar chevron popovers + reaction popover (open flags, anchors, timeouts).
  const menus = useControlBarMenus();

  const [settingsInitialTab, setSettingsInitialTab] = useState('profile');
  const [settingsInitialSectionId, setSettingsInitialSectionId] = useState<string | undefined>(undefined);
  const [deafened, setDeafened] = useState(() => readSetting('startDeafened'));
  const lastJoinTimeRef = useRef<number>(0);

  const [badgeNotificationsEnabled] = useSetting('badgeNotificationsEnabled');
  const [presenceTtsEnabled] = useSetting('presenceTtsEnabled');
  const [presencePulseEnabled] = useSetting('presencePulseEnabled');
  const [unreadCount, setUnreadCount] = useState(0);
  // Messages missed while the chat panel itself is closed (independent of OS
  // window focus, unlike unreadCount above) — drives the title-bar Chat badge.
  const [chatUnreadCount, setChatUnreadCount] = useState(0);


  // Focus/visibility (gates animations + video decode). On focus gain: clear the
  // unread badge and stop any queued TTS backlog.
  const handleWindowFocus = useCallback(() => {
    setUnreadCount(0);
    cancelSpeech();
  }, []);
  const { windowFocused, windowVisible } = useWindowFocus(handleWindowFocus);
  const [uiScale] = useSetting('uiScale');
  const [chatFontSize] = useSetting('chatFontSize');
  const [chatPosition] = useSetting('chatPosition');
  const [soundboardPosition] = useSetting('soundboardPosition');
  const [chatEnabled] = useSetting('chatEnabled');
  const [chatShowAvatars] = useSetting('chatShowAvatars');
  const [chatHistoryPersist] = useSetting('chatHistoryPersist');
  // Writes stay on the store: this setter also clears the stored logs.
  const applyChatHistoryPersist = store.setChatHistoryPersist;
  const [chatTtsEnabled, setChatTtsEnabled] = useSetting('chatTtsEnabled');
  const [reactionsEnabled] = useSetting('reactionsEnabled');
  const [reactionsButtonEnabled] = useSetting('reactionsButtonEnabled');
  const [soundboardEnabled] = useSetting('soundboardEnabled');
  const [soundboardVolume] = useSetting('soundboardVolume');
  const [soundboardButtonEnabled] = useSetting('soundboardButtonEnabled');
  const [soundboardPresetsEnabled] = useSetting('soundboardPresetsEnabled');
  const [soundboardCustomEnabled] = useSetting('soundboardCustomEnabled');
  const [soundboardShowPeerSounds] = useSetting('soundboardShowPeerSounds');
  const [soundboardMutedUsers, setSoundboardMutedUsers] = useSetting('soundboardMutedUsers');
  const [soundboardShowPeerColors] = useSetting('soundboardShowPeerColors');
  const [soundboardShowPeerIcons] = useSetting('soundboardShowPeerIcons');
  const [soundboardShowPeerLabels] = useSetting('soundboardShowPeerLabels');
  const [soundboardIconsEnabled, applySoundboardIconsEnabled] = useSetting('soundboardIconsEnabled');
  const [soundboardLabelsEnabled, applySoundboardLabelsEnabled] = useSetting('soundboardLabelsEnabled');
  const [soundboardKeybindDisplay] = useSetting('soundboardKeybindDisplay');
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
  const [soundboardColorSource] = useSetting('soundboardColorSource');
  const [rawSoundboardPositionColors] = useSetting('soundboardPositionColors');
  // null IS clip mode, which is why the two settings collapse into ONE value:
  // it is the sole dependency of the manifest memo in useSoundboardLibrary, so a
  // mode flip and a colour edit both move it. Threaded separately, forgetting
  // either dep silently stops the re-broadcast. Read up here rather than beside
  // the other positional settings because that hook is called above them.
  const activePositionColors = useMemo(
    () => (soundboardColorSource === 'position' ? normalizePositionColors(rawSoundboardPositionColors) : null),
    [soundboardColorSource, rawSoundboardPositionColors],
  );

  const [theme] = useSetting('theme');
  const [uiAccentColor] = useSetting('uiAccentColor');
  const [useSpaceUiAccentColor] = useSetting('useSpaceUiAccentColor');
  const [motionPreference] = useSetting('motionPreference');
  const [hideSpaceBanner] = useSetting('hideSpaceBanner');
  const [launchOnStartup, setLaunchOnStartup] = useSetting('launchOnStartup');
  const [alwaysOnTop, setAlwaysOnTop] = useSetting('alwaysOnTop');
  const [rememberWindowBounds] = useSetting('rememberWindowBounds');
  // Writes stay on the store: turning this off also clears the saved geometry.
  const applyRememberWindowBounds = store.setRememberWindowBounds;
  const [activeVideoMode, setActiveVideoMode] = useSetting('defaultVideoAction');

  // Connection params for the active space — defined early so effectiveUiAccentColor can read it.
  const activeSpace = spaces.find((s) => s.id === currentSpaceId);

  // The SHELL's accent only. Settings scopes `uiAccentColor` to itself (see
  // SettingsModal), so following the Space and owning a personal color are
  // independent choices rather than one overwriting the other.
  const effectiveUiAccentColor = useMemo(() => {
    if (useSpaceUiAccentColor && activeSpace?.uiAccentColor) {
      return sanitizeUiAccentColor(activeSpace.uiAccentColor) || DEFAULT_UI_ACCENT;
    }
    if (uiAccentColor) {
      return sanitizeUiAccentColor(uiAccentColor) || DEFAULT_UI_ACCENT;
    }
    return DEFAULT_UI_ACCENT;
  }, [useSpaceUiAccentColor, activeSpace?.uiAccentColor, uiAccentColor]);

  // Apply effective UI accent color to root CSS variables
  useEffect(() => {
    const root = document.documentElement;
    if (effectiveUiAccentColor.toLowerCase() === DEFAULT_UI_ACCENT) {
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

  // Assigned once useChatImages exists below. handleNewMessage must stay an
  // empty-deps callback, so it reaches the image queue through a ref rather than
  // taking it as a dependency.
  const queueChatImageRef = useRef<(msg: ChatMessage) => void>(() => {});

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
    if (msg.mentioned && !focused) notify('mention', `${msg.senderName} mentioned you`, msg.text);
    if (msg.image) queueChatImageRef.current(msg);
    if (
      // An image-only post has no text, so reading it aloud would just announce
      // the sender's name into silence.
      msg.text &&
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
      msg.text &&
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

  /**
   * The only images this device will serve: ones IT posted that are still in the
   * live buffer. Possessing a hash in the cache is not authorization to hand it
   * out — the cache also holds images pulled from other people, in other rooms
   * and other Spaces. Retracts for free on "Delete for me", a room or Space
   * switch, chat being turned off, and the MAX_MESSAGES slice.
   */
  const ownChatImages = useMemo(() => {
    const out = new Map<string, ChatImageMime>();
    for (const m of chat.messages) if (m.self && m.image) out.set(m.image.hash, m.image.mime);
    return out;
  }, [chat.messages]);

  const [chatImageDownload] = useSetting('chatImageDownload');
  const [chatImageError, setChatImageError] = useAutoClearError();
  const chatImages = useChatImages({
    peers: signaling.peers,
    send: signaling.send,
    subscribe: signaling.subscribe,
    iceServers,
    enabled: chatEnabled,
    mode: chatImageDownload,
    roomId: currentRoomId,
    ownImages: ownChatImages,
  });
  queueChatImageRef.current = (msg) => {
    if (msg.image) chatImages.queueFromMessage(msg.image, msg.userId);
  };

  // One batched cache probe per set of hashes on screen. This is what resolves a
  // RESTORED message whose bytes are still on disk: restored images are
  // deliberately never auto-pulled, so nothing else would ever mark them ready.
  const chatImageKey = chat.messages.map((m) => m.image?.hash ?? '').join(',');
  useEffect(() => {
    chatImages.probe(chat.messages.flatMap((m) => (m.image ? [m.image] : [])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatImageKey]);

  const loadChatImage = useCallback(
    (image: ChatImageMeta, fromUserId: string) => chatImages.loadImage(image, fromUserId),
    [chatImages],
  );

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
  useEffect(() => setTransferInRoom(inRoom), [inRoom]);
  const currentRoom = rooms.find((r) => r.id === currentRoomId) ?? null;
  const currentRoomCap = MAX_PEERS_HYBRID;
  const totalInRoom = inRoom ? signaling.peers.length + 1 : 0;
  const rawUsers = useSpacePresence(signaling, signaling.rooms);
  const userColors = useMemo(() => new Map(rawUsers.map((u) => [u.id, u.color])), [rawUsers]);

  // The USERS list shows only OTHER users — self has its own section at the
  // bottom of the sidebar, so listing self here would be redundant.
  const users = useMemo(
    () => rawUsers
      .filter((u) => u.id !== userId)
      .map((u) => ({ ...u, avatarUrl: u.avatarUrl ?? undefined })),
    [rawUsers, userId],
  );

  // Looked up rather than stored, so a room deleted while its settings are open just closes them.
  const roomSettingsRoom = rooms.find((r) => r.id === roomSettingsTarget) ?? null;
  // ...and forgotten, because room ids are slugs: a later "general" (every Space has
  // one) would otherwise reopen them out of nowhere.
  useEffect(() => {
    if (roomSettingsTarget && !roomSettingsRoom) setRoomSettingsTarget(null);
  }, [roomSettingsTarget, roomSettingsRoom]);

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

  const {
    ownerUserId,
    amOwner,
    amModerator,
    moderatorUserId,
    modNotice,
    setModNotice,
    userMenu,
    setUserMenu,
    openUserMenu,
    kickFromRoom,
    kickFromSpace,
    banUser,
    unbanUser,
    toggleRoomLock,
    toggleSoundboardMute,
    toggleSpaceLock,
    setSpaceSharedFoldersOff,
    transferOwnership,
    saveSpaceFallbacks,
    canManageRoom,
  } = useModerationActions({
    spaceOwnerId: activeSpace?.ownerId ?? null,
    userId,
    selfId: signaling.selfId,
    moderatorId: signaling.moderatorId,
    peers: signaling.peers,
    send: signaling.send,
  });

  // The owner may lock any OCCUPIED room (the server no-ops an empty one, since
  // nothing would ever clear its lock); a moderator only their own. One rule for
  // the menu and Room Settings.
  const canLockRoom = (roomId: string): boolean =>
    signaling.status === 'connected' &&
    (amOwner
      ? roomId === currentRoomId || users.some((u) => u.roomId === roomId)
      : amModerator && roomId === currentRoomId);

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

  // One seed per connection: once this connection confirms us as owner, restore
  // the server's (possibly restart-emptied) ban list + space lock from our
  // persisted copy. Idempotent server-side (apply-if-absent), so a duplicate or
  // late send is a harmless no-op.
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
        joinSecret: activeSpaceJoinSecret,
        // Minted here on first join to this Space and persisted, so it's
        // available before the socket opens and on every later reconnect.
        identityToken: ensureSpaceIdentityToken(currentSpaceId),
        signalingUrls: signalingEndpoints,
        ownerId: activeSpace?.ownerId ?? null,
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

  useSpaceSync({
    subscribe: signaling.subscribe,
    send: signaling.send,
    currentSpaceId,
    currentRoomId,
    connected: signaling.status === 'connected',
    userId,
    spaces,
    updateSpaceSettings,
    updateSpaceOwnerId,
    updateSpaceBanner,
    updateSpaceUiAccent,
    updateSpaceModeration,
    setPendingSpaceName,
    leaveRoom,
    setModNotice,
  });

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
  useAutoIdle(selfStatus, applyStatus);

  function joinRoom(id: string): RoomRefusal | undefined {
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

    // Locked and full rooms are refused here, and the row flashes whatever refused
    // it. The server refuses them too, but only after leaving the current room,
    // so this pre-block is what keeps you where you were.
    if (signaling.lockedRooms.includes(id) && !amOwner) return 'room-locked';
    const target = rooms.find((r) => r.id === id);
    const occupancy = users.filter((u) => u.roomId === id).length;
    if (target && occupancy >= roomCapacity(target)) return 'room-full';

    lastJoinTimeRef.current = Date.now();
    setCurrentRoomId(id);
    mesh.prepareMedia();
    signaling.joinRoom(id);
  }

  function createRoom(label: string, icon: string): void {
    // Belt to the onCreateRoom pre-check's suspenders: one created room per
    // standard member (the server enforces this too and would resync us back).
    if (!amOwner && rooms.some((r) => r.createdBy === userId)) {
      setModNotice('You already manage a room. Delete it to create another.');
      setCreateOpen(false);
      return;
    }
    const id = slugify(label);
    const next = rooms.some((r) => r.id === id)
      ? rooms
      : [...rooms, { id, label, icon, ...(userId ? { createdBy: userId } : {}) }];
    updateRooms(next);
    setCreateOpen(false);
    if (signaling.status === 'connected' && currentSpaceId) {
      signaling.send({ type: 'update-rooms', spaceId: currentSpaceId, rooms: next });
    }
    joinRoom(id);
  }

  // Edits never move anyone: the room `id` is the signaling room, and it stays put.
  function updateRoom(id: string, patch: Partial<Pick<Room, 'label' | 'icon' | 'userLimit' | 'featuresOff'>>): void {
    const next = rooms.map((r) => (r.id === id ? { ...r, ...patch } : r));
    updateRooms(next);
    if (signaling.status === 'connected' && currentSpaceId) {
      signaling.send({ type: 'update-rooms', spaceId: currentSpaceId, rooms: next });
    }
  }

  function setRoomFeature(id: string, feature: RoomFeature, enabled: boolean): void {
    const off = sanitizeRoomFeatures(rooms.find((r) => r.id === id)?.featuresOff).filter((f) => f !== feature);
    const next = enabled ? off : sanitizeRoomFeatures([...off, feature]);
    updateRoom(id, { featuresOff: next.length ? next : undefined });
  }

  function deleteRoom(id: string): void {
    const next = rooms.filter((r) => r.id !== id);
    updateRooms(next);
    if (signaling.status === 'connected' && currentSpaceId) {
      signaling.send({ type: 'update-rooms', spaceId: currentSpaceId, rooms: next });
    }
    if (id === currentRoomId) leaveRoom();
  }

  // The live buffer has to go too when it is this room: it is still on screen,
  // and its next save would write the erased messages straight back.
  function clearRoomChat(id: string): void {
    if (!currentSpaceId) return;
    if (id === currentRoomId) clearChatView();
    void window.chickadee?.chatHistory?.clear(currentSpaceId, id);
  }

  async function handleSpaceSetup(val: string, action: 'create' | 'join', customSignalingUrl?: string, joinSecret?: string, name?: string, bannerDataUrl?: string): Promise<AddSpaceResult> {
    const result = await addSpace(val, action, customSignalingUrl, joinSecret, bannerDataUrl);
    // Onboarding commits the display name only once the space is confirmed, so a
    // failed join doesn't leave the first run half-applied.
    if (name && result.ok) {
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
    mesh.setNoiseSuppression(on);
  }

  function applyEchoCancellation(on: boolean): void {
    setEchoCancellation(on);
    mesh.setEchoCancellation(on);
  }

  function applyAutoGainControl(on: boolean): void {
    setAutoGainControl(on);
    mesh.setAutoGainControl(on);
  }

  const applyInputDevice = useCallback((id: string) => {
    setInputDeviceId(id);
    mesh.setInputDevice(id);
  }, [mesh.setInputDevice]);

  // Side-panel + sidebar geometry: the dragged widths, the divider handlers and
  // the two IPC edges that keep the OS window in step.
  const {
    showCompactPanels,
    chatPanelWidth,
    soundboardPanelWidth,
    sidebarWidthScale,
    panelOrder,
    arrangement,
    dockOutermost,
    dockInner,
    snapshotDivider,
    handleRoomDivider,
    handleBalanceDivider,
    handleSidebarResize,
  } = usePanelLayout({ inRoom, chatOpen, soundboardPanelOpen, compactMode });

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

  const [sharedFolderEnabled] = useSetting('sharedFolderEnabled');
  const [sharedFolderSpaces] = useSetting('sharedFolderSpaces');
  const [trustedFolderViewers] = useSetting('trustedFolderViewers');
  const sharedFolderStatus = useSharedFolderStatus(false);
  const sharingLive = sharedFolderEnabled && sharedFolderStatus?.state === 'ready';
  const sharedFoldersOff =
    signaling.status === 'connected' ? signaling.sharedFoldersOff : (activeSpace?.sharedFoldersOff ?? false);
  const shareAudience = sharingLive && !sharedFoldersOff ? audienceFor(sharedFolderSpaces, currentSpaceId) : undefined;
  // Presence carries Everyone mode only; Trusted Folder Viewers get directed notices.
  useEffect(() => {
    signaling.setSharedFolder(shareAudience === 'everyone');
  }, [shareAudience, signaling.setSharedFolder]);
  const trustedViewers = useMemo(() => trustedViewerIds(trustedFolderViewers), [trustedFolderViewers]);
  const sharingLabel =
    shareAudience === 'everyone'
      ? `Sharing your folder with everyone in ${activeSpace?.name ?? 'this Space'}`
      : shareAudience === 'trusted'
        ? `Sharing your folder with ${trustedViewers.size} Trusted Folder Viewer${trustedViewers.size === 1 ? '' : 's'}`
        : undefined;

  // P2P file transfers to space members (USERS-row send button + drag-drop +
  // accept modal + the floating transfer tray), and the shared folder's pulls.
  const fileTransfers = useFileTransfers({
    spacePresence: signaling.spacePresence,
    send: signaling.send,
    subscribe: signaling.subscribe,
    iceServers,
    windowFocused,
    onSettled: (status) => {
      if (status === 'done') playCue('transfer-done');
      else if (status === 'error') playCue('transfer-failed');
    },
    selfUserId: userId,
    selfSessionId: signaling.status === 'connected' ? (signaling.selfId ?? '') : '',
    currentSpaceId,
    sharingLive,
    spaceOff: sharedFoldersOff,
  });
  const { sendFilesTo, grantedSessions } = fileTransfers;
  const incomingOffer = fileTransfers.incomingOffer;

  const browsableUserIds = useMemo(() => {
    const ids = new Set<string>();
    if (sharedFoldersOff) return ids;
    for (const p of signaling.spacePresence) {
      if (p.leftAt !== undefined || p.peer.userId === userId) continue;
      if (p.peer.sharedFolder || grantedSessions.has(p.peer.id)) ids.add(p.peer.userId);
    }
    return ids;
  }, [sharedFoldersOff, signaling.spacePresence, grantedSessions, userId]);
  const [browseTarget, setBrowseTarget] = useState<{ userId: string; name: string } | null>(null);
  const openBrowser = useCallback((id: string, name: string) => setBrowseTarget({ userId: id, name }), []);
  useEffect(() => {
    if (!browseTarget || browsableUserIds.has(browseTarget.userId)) return;
    setBrowseTarget(null);
    setModNotice(`${browseTarget.name}'s shared folder is no longer available.`);
  }, [browseTarget, browsableUserIds, setModNotice]);

  // electron-updater bridge (NSIS-installed builds only — no-op on portable/dev).
  const appUpdate = useAppUpdate();

  const soundboardLibrary = useSoundboardLibrary({
    send: signaling.send,
    setSoundboardClips: signaling.setSoundboardClips,
    enabled: soundboardEnabled,
    customEnabled: soundboardCustomEnabled,
    positionColors: activePositionColors,
  });
  // The only clips this device will serve to a peer, and the only ones a peer
  // may trigger on it beyond what the room advertises: its own, currently
  // marked shared. Memoized so both hooks' ref mirrors are stable.
  const activeOwnHashes = useMemo(
    () => new Set(soundboardLibrary.activeOwnClips.map((c) => c.hash)),
    [soundboardLibrary.activeOwnClips],
  );
  // Both server-side states, resolved once: a moderator muted this client in
  // the room, or the room's soundboard is off for everyone.
  // Reads the list through readSetting rather than closing over it, so the
  // callback identity is stable: ParticipantTile is memoized, and a prop that
  // changed on every mute would defeat the memo the USERS grid depends on.
  const toggleSoundboardMuteForUser = useCallback(
    (uid: string) => {
      const muted = readSetting('soundboardMutedUsers');
      setSoundboardMutedUsers(muted.includes(uid) ? muted.filter((id) => id !== uid) : [...muted, uid]);
    },
    [setSoundboardMutedUsers],
  );
  // Revalidated, since a Space may point at any signaling server and a malformed
  // value here would throw in render.
  const roomFeaturesOff = sanitizeRoomFeatures(currentRoom?.featuresOff);
  const roomSoundboardOff = roomFeaturesOff.includes('soundboard');
  const roomChatOff = roomFeaturesOff.includes('chat');
  const roomReactionsOff = roomFeaturesOff.includes('reactions');
  const soundboardBlock: SoundboardBlock =
    roomSoundboardOff ? 'room-off' : signaling.mutedSoundboards.includes(userId) ? 'muted' : null;
  const soundboardPlayback = useSoundboardPlayback({
    subscribe: signaling.subscribe,
    send: signaling.send,
    enabled: soundboardEnabled,
    volume: soundboardVolume,
    mutedUserIds: soundboardMutedUsers,
    blocked: soundboardBlock !== null,
    customEnabled: soundboardCustomEnabled,
    peers: signaling.peers,
    activeOwnHashes,
    selfColor,
    spawnFloat: floatParticles.spawn,
  });
  const soundboardSync = useSoundboardSync({
    peers: signaling.peers,
    send: signaling.send,
    subscribe: signaling.subscribe,
    iceServers,
    enabled: soundboardEnabled,
    customEnabled: soundboardCustomEnabled,
    activeOwnHashes,
  });

  const [rawSoundboardHotkeys, applySoundboardHotkeys] = useSetting('soundboardHotkeys');
  const soundboardHotkeys = useMemo(() => normalizeHotkeys(rawSoundboardHotkeys), [rawSoundboardHotkeys]);
  const [rawSoundboardMidiNotes, applySoundboardMidiNotes] = useSetting('soundboardMidiNotes');
  const soundboardMidiNotes = useMemo(() => normalizeMidiNotes(rawSoundboardMidiNotes), [rawSoundboardMidiNotes]);
  const [rawSoundboardGroupHotkeys, applySoundboardGroupHotkeys] = useSetting('soundboardGroupHotkeys');
  const soundboardGroupHotkeys = useMemo(() => normalizeGroupHotkeys(rawSoundboardGroupHotkeys), [rawSoundboardGroupHotkeys]);
  const [rawSoundboardGroupMidiNotes, applySoundboardGroupMidiNotes] = useSetting('soundboardGroupMidiNotes');
  const soundboardGroupMidiNotes = useMemo(() => normalizeGroupMidiNotes(rawSoundboardGroupMidiNotes), [rawSoundboardGroupMidiNotes]);
  const [soundboardHotkeysGlobal] = useSetting('soundboardHotkeysGlobal');
  const [midiEnabled] = useSetting('midiEnabled');
  const [rawKeybindMidiNotes, applyKeybindMidiNotes] = useSetting('keybindMidiNotes');
  const keybindMidiNotes = useMemo(() => normalizeKeybindMidiNotes(rawKeybindMidiNotes), [rawKeybindMidiNotes]);
  const [midiLearnTarget, setMidiLearnTarget] = useState<string | null>(null);

  const soundboardPositions = useSoundboardHotkeys({
    hotkeys: soundboardHotkeys,
    global: soundboardHotkeysGlobal,
    enabled: soundboardEnabled,
    customEnabled: soundboardCustomEnabled,
    activeOwnClips: soundboardLibrary.activeOwnClips,
    triggerClip: soundboardPlayback.triggerClip,
    groupHotkeys: soundboardGroupHotkeys,
    allOwnClips: soundboardLibrary.ownClips,
    groups: soundboardLibrary.groups,
    onToggleGroup: soundboardLibrary.setGroupShared,
  });

  // Notes are gated exactly as the accelerators below are blanked to '', so a
  // switched-off feature can't be driven from a pad either. The soundboard's
  // notes must DROP OUT of the map rather than merely no-op, or an inert
  // position would still shadow an action bound to the same note.
  const soundboardMidiActive = soundboardEnabled && soundboardCustomEnabled;
  const midiBindings = useMemo(
    () =>
      resolveNoteBindings({
        keybindNotes: gateKeybindNotes(keybindMidiNotes, { chatEnabled, soundboardEnabled }),
        positionNotes: soundboardMidiActive ? soundboardMidiNotes : [],
        groupNotes: soundboardMidiActive ? soundboardGroupMidiNotes : {},
        groups: soundboardLibrary.groups,
      }),
    [
      keybindMidiNotes, chatEnabled, soundboardEnabled, soundboardMidiActive,
      soundboardMidiNotes, soundboardGroupMidiNotes, soundboardLibrary.groups,
    ],
  );

  const handleMidiLearned = useCallback(
    (id: string, note: number) => {
      setMidiLearnTarget(null);
      if (id.startsWith('position:')) {
        const position = Number(id.slice('position:'.length));
        applySoundboardMidiNotes(soundboardMidiNotes.map((n, i) => (i === position ? note : n)));
      } else if (id.startsWith('group:')) {
        applySoundboardGroupMidiNotes({ ...soundboardGroupMidiNotes, [id.slice('group:'.length)]: note });
      } else {
        applyKeybindMidiNotes({ ...keybindMidiNotes, [id]: note });
      }
    },
    [
      applySoundboardMidiNotes, soundboardMidiNotes,
      applySoundboardGroupMidiNotes, soundboardGroupMidiNotes,
      applyKeybindMidiNotes, keybindMidiNotes,
    ],
  );

  // Send/drop entry points, the window-level drop guard, and the trust list.
  const {
    sendFileTo,
    dropFiles,
    trustSender,
    setTrustSender,
    acceptIncomingOffer,
    toggleTrustedSender,
    toggleTrustedViewer,
  } = useFileTransferGlue({
    sendFilesTo,
    incomingOffer,
    acceptIncoming: fileTransfers.acceptIncoming,
  });

  // Sidebar actions open a real modal (Settings, Create Room, Room Settings, Space Settings,
  // Add a Space) that needs more width than the compact dock strip. Rather than
  // leave compact mode (which would re-show the room + re-decode video behind the
  // modal, and persist the exit), temporarily widen the OS window while any of them is
  // open — the app stays compact and snaps back to the dock on close.
  //
  // The width is the open overlay's OWN. One flat number sized for the settings
  // panel left every 420px dialog centered in a 960px window, i.e. half a screen
  // of empty scrim, and the dock visibly lurching twice as far as it had to.
  const overlayExpandWidth = !compactMode
    ? 0
    : settingsOpen || spaceSettingsTarget != null || roomSettingsRoom != null
      ? SETTINGS_EXPAND_WIDTH
      : legalOpen || browseTarget != null
        ? WIDE_MODAL_EXPAND_WIDTH
        : createOpen || spaceSetup != null || aboutOpen || helpOpen
          ? MODAL_EXPAND_WIDTH
          : 0;

  useEffect(() => {
    // CSS px to window px: at 150% an unscaled 960 would be a 640px layout.
    window.chickadee?.windowControls?.setOverlayExpand?.(Math.round(overlayExpandWidth * uiScale));
  }, [overlayExpandWidth, uiScale]);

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

  // A popover opened before reactions were switched off would still send them,
  // and each would float locally while reaching nobody.
  useEffect(() => {
    if (roomReactionsOff) menus.closeReactionMenu();
  }, [roomReactionsOff, menus.closeReactionMenu]);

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


  function applyChatTtsEnabled(on: boolean): void {
    setChatTtsEnabled(on);
    if (!on) cancelSpeech(); // stop any in-progress speech when disabled
  }

  function applyLaunchOnStartup(on: boolean): void {
    setLaunchOnStartup(on);
    void window.chickadee?.setLoginItem?.(on);
  }

  function applyAlwaysOnTop(on: boolean): void {
    setAlwaysOnTop(on);
    void window.chickadee?.setAlwaysOnTop?.(on);
  }

  function handleResetLayout(): void {
    writeSetting('sidebarWidthScale', 1.0);
    writeSetting('chatPanelWidth', 280);
    writeSetting('soundboardPanelWidth', 280);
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
      playCue(nextDeaf ? 'deafen' : 'undeafen');
      if (signaling.status === 'connected') {
        signaling.send({ type: 'deafen-state', deafened: nextDeaf });
      }
      return nextDeaf;
    });
  }, [signaling.status, signaling.send]);

  /**
   * Holds the mic open for `pttReleaseMs` after the key comes up, so releasing
   * on the last syllable doesn't clip it. Cleared by anything that must cut
   * transmission NOW — a re-press, and either mute path — or the delay would
   * outlive the intent that ended it.
   */
  const pttReleaseTimerRef = useRef<number | null>(null);
  const cancelPttRelease = useCallback(() => {
    if (pttReleaseTimerRef.current == null) return;
    window.clearTimeout(pttReleaseTimerRef.current);
    pttReleaseTimerRef.current = null;
  }, []);

  useEffect(() => cancelPttRelease, [cancelPttRelease]);

  const handleToggleMic = useCallback(() => {
    // Flip the persistent mute intent; the baseline gating effect re-derives the
    // transmit gate per mode. Cut transmit immediately on mute so it feels instant.
    cancelPttRelease();
    setMicMuted((m) => {
      const next = !m;
      if (next) mesh.setMicEnabled(false);
      return next;
    });
  }, [mesh.setMicEnabled, cancelPttRelease]);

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

  // Reset selected room if connection hits a terminal state (closed, kicked, or error)
  useEffect(() => {
    if (signaling.status === 'kicked' || signaling.status === 'error' || signaling.status === 'closed') {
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
    presenceTtsEnabled,
    presencePulseEnabled,
  });

  // Comma-joined ids currently sharing their screen (a '_self' sentinel plus
  // any peer with a live screenStreamId), for the screen-share start/stop cue.
  const sharingScreenIdsStr = useMemo(() => {
    const ids = signaling.peers.filter((p) => p.screenStreamId).map((p) => p.id);
    if (mesh.sharingScreen) ids.push('_self');
    return ids.sort().join(',');
  }, [signaling.peers, mesh.sharingScreen]);

  useSfxEvents({
    currentSpaceId,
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
    cancelPttRelease();
    if (micMuted) {
      playCue('ptt-blocked');
      return;
    }
    mesh.setMicEnabled(true);
  }, [micMuted, mesh.setMicEnabled, cancelPttRelease]);

  const onPttStop = useCallback(() => {
    cancelPttRelease();
    if (pttReleaseMs <= 0) {
      mesh.setMicEnabled(false);
      return;
    }
    pttReleaseTimerRef.current = window.setTimeout(() => {
      pttReleaseTimerRef.current = null;
      mesh.setMicEnabled(false);
    }, pttReleaseMs);
  }, [mesh.setMicEnabled, pttReleaseMs, cancelPttRelease]);

  const onPttToggle = useCallback(() => {
    if (micMuted) {
      playCue('ptt-blocked');
      return;
    }
    mesh.toggleMic();
  }, [micMuted, mesh.toggleMic]);

  const onMuteStart = useCallback(() => {
    cancelPttRelease();
    setMicMuted(true);
    mesh.setMicEnabled(false); // cut transmit immediately; the gating effect reasserts
  }, [mesh.setMicEnabled, cancelPttRelease]);

  const onMuteStop = useCallback(() => {
    setMicMuted(false); // the baseline gating effect re-opens per the current mode
  }, []);

  const onMuteToggle = useCallback(() => {
    handleToggleMic();
  }, [handleToggleMic]);

  // One definition of what each bindable action DOES, so the key path and the
  // MIDI path can never drift. `start`/`stop` exist only for the three actions
  // with a Hold mode; everything else is toggle-only.
  const keybindActions: Record<KeybindSettingKey, KeybindAction> = {
    pushToTalkKey: { toggle: onPttToggle, start: onPttStart, stop: onPttStop },
    muteKey: { toggle: onMuteToggle, start: onMuteStart, stop: onMuteStop },
    deafenKey: {
      toggle: toggleDeafen,
      start: () => { if (!deafened) toggleDeafen(); },
      stop: () => { if (deafened) toggleDeafen(); },
    },
    cameraKey: { toggle: () => { mesh.toggleCamera(); } },
    screenShareKey: {
      toggle: () => { mesh.sharingScreen ? mesh.stopScreenShare() : setPickerOpen(true); },
    },
    chatPanelKey: { toggle: toggleChat },
    soundboardPanelKey: { toggle: toggleSoundboardPanel },
    ttsToggleKey: { toggle: () => applyChatTtsEnabled(!chatTtsEnabled) },
    ttsStopKey: { toggle: cancelSpeech },
    leaveRoomKey: { toggle: leaveRoom },
    compactModeKey: { toggle: toggleCompactMode },
  };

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
    onDeafenStart: keybindActions.deafenKey.start!,
    onDeafenStop: keybindActions.deafenKey.stop!,
    onDeafenToggle: keybindActions.deafenKey.toggle,
    cameraKey,
    onCameraToggle: keybindActions.cameraKey.toggle,
    screenShareKey,
    onScreenShareToggle: keybindActions.screenShareKey.toggle,
    chatPanelKey: chatEnabled ? chatPanelKey : '',
    onChatPanelToggle: keybindActions.chatPanelKey.toggle,
    soundboardPanelKey: soundboardEnabled ? soundboardPanelKey : '',
    onSoundboardPanelToggle: keybindActions.soundboardPanelKey.toggle,
    ttsToggleKey,
    onTtsToggle: keybindActions.ttsToggleKey.toggle,
    ttsStopKey,
    onTtsStop: keybindActions.ttsStopKey.toggle,
    leaveRoomKey,
    onLeaveRoomToggle: keybindActions.leaveRoomKey.toggle,
    compactModeKey,
    onCompactModeToggle: keybindActions.compactModeKey.toggle,
    localStream: mesh.localStream,
  });

  // Hold/toggle applied the way main's `hotkeyKeyDown`/`hotkeyKeyUp` apply it to
  // a key. No `isHeld` bookkeeping: that swallows OS key-repeat, which MIDI has
  // none of. `src/main` is outside the renderer's tsconfig, so this is a
  // deliberate re-statement of those four lines rather than an import.
  const holdModes: Partial<Record<KeybindSettingKey, 'hold' | 'toggle'>> = {
    pushToTalkKey: pttMode,
    muteKey: muteMode,
    deafenKey: deafenMode,
  };
  const fireMidi = (id: string, edge: 'press' | 'release'): void => {
    if (id.startsWith('position:')) {
      if (edge === 'press') soundboardPositions.triggerPosition(Number(id.slice('position:'.length)));
      return;
    }
    if (id.startsWith('group:')) {
      if (edge === 'press') soundboardPositions.triggerGroup(id.slice('group:'.length));
      return;
    }
    const action = keybindActions[id as KeybindSettingKey];
    if (!action) return;
    const hold = holdModes[id as KeybindSettingKey] === 'hold';
    if (edge === 'press') (hold && action.start ? action.start : action.toggle)();
    else if (hold && action.stop) action.stop();
  };

  const midiStatus = useMidiTriggers({
    enabled: midiEnabled,
    bindings: midiBindings,
    onPress: (id) => fireMidi(id, 'press'),
    onRelease: (id) => fireMidi(id, 'release'),
    learnTarget: midiLearnTarget,
    onLearned: handleMidiLearned,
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
    }
    if (cameraDeviceId && !devices.videoInputs.some((d) => d.deviceId === cameraDeviceId)) {
      setCameraDeviceId('');
    }
    if ((inRoom || settingsOpen) && !mesh.localStream) {
      mesh.prepareMedia();
    }
  }, [devices.inputs, devices.videoInputs, devices.scanned, inputDeviceId, cameraDeviceId, inRoom, settingsOpen, mesh.localStream, mesh.prepareMedia]);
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
            connectionState={media?.connectionState ?? 'new'}
            health={media?.health ?? 'ok'}
            avatarUrl={peer.avatarDataUrl ?? null}
            volume={deafened ? 0 : (volumes[peer.id] ?? 1) * outputVolume}
            peerVolume={volumes[peer.id] ?? 1}
            peerId={peer.id}
            userId={peer.userId}
            onVolumeChange={handleVolumeChange}
            onToggleMute={togglePeerMute}
            soundboardMuted={soundboardMutedUsers.includes(peer.userId)}
            onToggleSoundboardMute={toggleSoundboardMuteForUser}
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

  // At most ONE large tile per room. The decision (who's on stage, whether we've
  // opted in, which stream kind) is the pure, unit-tested selectStage; here we
  // only resolve ids back to the live Peer/MediaStream objects. Null source →
  // large "Watch" placeholder.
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

  // Watch from the compact dock. Leaving compact is not a convenience here: the
  // dock broadcasts wantsVideo:false, so senders pause our video while docked
  // and there is nothing to render until we're out. Both setStates batch, so the
  // sink-state effect sends the subscription and wantsVideo:true in one message.
  const watchStage = useCallback(() => {
    if (stageUserId) joinVideo(stageUserId);
    setCompactMode(false);
    store.setCompactMode(false);
  }, [stageUserId, joinVideo]);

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
    roomSettingsRoom != null ||
    spaceSettingsTarget != null ||
    spaceSetup != null ||
    aboutOpen ||
    legalOpen ||
    helpOpen ||
    pendingTakeover != null ||
    incomingOffer != null ||
    browseTarget != null;
  const fillScreenState = useFillScreen({
    active: fillScreenAvailable && !compactMode,
    escapeReserved: anyOverlayOpen,
  });

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent): void {
      if ((e.ctrlKey || e.metaKey) && (e.key === ',' || e.key === '<')) {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
        return;
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !anyOverlayOpen &&
        chatEnabled &&
        !isTextEntryTarget(document.activeElement)
      ) {
        e.preventDefault();
        if (!chatOpen) {
          setChatOpen(true);
          store.setChatVisible(true);
          setChatUnreadCount(0);
        }
        requestAnimationFrame(() => {
          document.querySelector<HTMLTextAreaElement>('.chat-composer textarea')?.focus();
        });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anyOverlayOpen, chatEnabled, chatOpen]);

  const errors = [mesh.micError, mesh.cameraError, mesh.screenError, chatImageError, modNotice].filter(Boolean);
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
        chatOff={roomChatOff}
        onDeleteLocal={chat.deleteLocal}
        imageStateFor={chatImages.stateFor}
        onLoadImage={loadChatImage}
        imagesEnabled={chatEnabled && chatImageDownload !== 'off' && !roomChatOff}
        onImageError={setChatImageError}
        identities={chatIdentities}
        selfName={displayName}
        memberNames={chatMemberNames}
        showAvatars={chatShowAvatars}
        roomId={currentRoomId}
        ownerUserId={ownerUserId}
        chatFontSize={chatFontSize}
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
        allOwnClips={soundboardLibrary.ownClips}
        ownGroups={soundboardLibrary.groups}
        onToggleGroup={soundboardLibrary.setGroupShared}
        pendingHashes={soundboardSync.pendingHashes}
        peers={signaling.peers}
        presetsEnabled={soundboardPresetsEnabled}
        customEnabled={soundboardCustomEnabled}
        peerSoundsEnabled={soundboardShowPeerSounds}
        peerColorsEnabled={soundboardShowPeerColors}
        peerIconsEnabled={soundboardShowPeerIcons}
        peerLabelsEnabled={soundboardShowPeerLabels}
        iconsEnabled={soundboardIconsShown}
        labelsEnabled={soundboardLabelsShown}
        keybindDisplay={soundboardKeybindDisplay}
        hotkeys={soundboardHotkeys}
        groupHotkeys={soundboardGroupHotkeys}
        ownPositionColors={activePositionColors}
        selfName={displayName}
        selfAccent={selfColor}
        onTrigger={soundboardPlayback.triggerClip}
        subscribeRests={soundboardPlayback.subscribeRests}
        block={soundboardBlock}
        side={soundboardPosition}
        dividerSide={dividerSideFor({ compact: compactMode, side: soundboardPosition })}
        panelWidth={soundboardPanelWidth}
        fillDock={compactMode && dockOutermost === 'soundboard'}
        onDividerStart={snapshotDivider}
        onDividerDrag={dividerFor('soundboard')}
        onOpenSettings={() => {
          setSettingsInitialTab('soundboard');
          setSettingsInitialSectionId('section-soundboard-catalog');
          setSettingsOpen(true);
        }}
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
              setModNotice('You already manage a room. Delete it to create another.');
              return;
            }
            setCreateOpen(true);
          }}
          onRoomSettings={setRoomSettingsTarget}
          onDeleteRoom={deleteRoom}
          canManageRoom={canManageRoom}
          canLockRoom={canLockRoom}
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
          onCreateSpace={() => setSpaceSetup('create')}
          onJoinSpace={() => setSpaceSetup('join')}
          onDeleteSpace={deleteSpace}
          onSpaceSettings={(id) => setSpaceSettingsTarget(id)}
          spaceLocked={signaling.status === 'connected' ? signaling.spaceLocked : (spaces.find((s) => s.id === currentSpaceId)?.locked ?? false)}
          onToggleSpaceLock={toggleSpaceLock}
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
          onSendFile={sendFileTo}
          onDropFiles={dropFiles}
          browsableUserIds={browsableUserIds}
          onBrowseFolder={openBrowser}
          sharingLabel={sharingLabel}
          ownerUserId={ownerUserId}
          moderatorUserId={moderatorUserId}
          amOwner={amOwner}
          lockedRoomIds={signaling.lockedRooms}
          onToggleRoomLock={toggleRoomLock}
          onToggleRoomFeature={setRoomFeature}
          onUserContextMenu={openUserMenu}
          live={
            compactMode ? (
              <SidebarLive
                selfScreen={mesh.sharingScreen}
                selfCamera={mesh.cameraEnabled}
                onStopScreen={mesh.stopScreenShare}
                onStopCamera={mesh.toggleCamera}
                stageName={stagePeer ? stageName : ''}
                stageAvatarUrl={stagePeer ? stageAvatarUrl : null}
                stageColor={stagePlaceholderColor}
                onWatch={watchStage}
              />
            ) : null
          }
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
                        selfMuted={!micButtonOn}
                        selfDeafened={deafened}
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
                <div className="room">
                  <ul className="grid" data-count={Math.min(totalInRoom, currentRoomCap)}>
                    {tiles}
                  </ul>
                </div>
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
              reactionsOff={roomReactionsOff}
              onLeave={leaveRoom}
              deafened={deafened}
              onToggleDeafen={toggleDeafen}
              onOutputMenu={menus.openOutputMenu}
              onMouseEnterReact={menus.cancelReactionCloseTimeout}
              onMouseLeaveReact={menus.startReactionCloseTimeout}
              selfSpeaking={selfSpeaking}
              fillScreen={fillScreenState.fillScreen}
              menuOpen={anyMenuOpen}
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
                vadReleaseMs={vadReleaseMs}
                onChangeVadReleaseMs={applyVadReleaseMs}
                onOpenVoiceSettings={() => { menus.closeInputModeMenu(); setSettingsInitialTab('audio'); setSettingsOpen(true); }}
                onClose={menus.closeInputModeMenu}
                anchorRect={menus.inputModeMenuAnchor}
                analyserNode={mesh.analyserNode}
              />
            )}
            {menus.videoMenuOpen && menus.videoMenuAnchor && (
              <VideoMenu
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
                  <p>Choose a room from the sidebar, or create your own.</p>
                </>
              ) : spaces.length > 0 ? (
                <>
                  <h2>Pick a space to continue</h2>
                  <p>Choose one from the space menu in the sidebar.</p>
                </>
              ) : (
                <>
                  <h2>Chirp...? Aren't you forgetting something?</h2>
                  <p>Create or join a space to get started.</p>
                  <div className="empty-lounge__actions">
                    <button className="btn btn--primary" onClick={() => setSpaceSetup('create')}>
                      Create Space
                    </button>
                    <button className="btn btn--ghost" onClick={() => setSpaceSetup('join')}>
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
        const targetPeer = inRoom ? signaling.peers.find((p) => p.userId === userMenu.userId) : undefined;
        const targetInMyRoom = targetPeer != null;
        const showKickRoom =
          !targetIsSelf && !targetIsOwner && (amOwner ? targetInARoom : amModerator && targetInMyRoom);
        const showKickSpace = amOwner && !targetIsSelf && targetOnline;
        const showBan = amOwner && !targetIsSelf;
        // Local mute is not moderation: anyone may silence anyone else's
        // soundboard for themselves, so this is the one item the matrix above
        // does not gate — only self is excluded, having nothing to mute.
        const showLocalMute = !targetIsSelf;
        const showModMute =
          !targetIsSelf && !targetIsOwner && targetInMyRoom && (amOwner || amModerator);
        if (!showKickRoom && !showKickSpace && !showBan && !showLocalMute && !showModMute) return null;
        return (
          <UserContextMenu
            menu={userMenu}
            showKickRoom={showKickRoom}
            showKickSpace={showKickSpace}
            showBan={showBan}
            showLocalMute={showLocalMute}
            locallyMuted={soundboardMutedUsers.includes(userMenu.userId)}
            voiceMuted={mutedUserIds.has(userMenu.userId)}
            volume={targetPeer && !targetIsSelf ? (volumes[targetPeer.id] ?? 1) : undefined}
            onVolumeChange={targetPeer && !targetIsSelf ? (v) => handleVolumeChange(targetPeer.id, v) : undefined}
            onBrowseFolder={browsableUserIds.has(userMenu.userId) ? openBrowser : undefined}
            trustedSender={autoAcceptUsers.some((u) => u.userId === userMenu.userId)}
            onToggleTrustedSender={targetIsSelf || incomingFiles === 'nobody' ? undefined : toggleTrustedSender}
            trustedViewer={trustedViewers.has(userMenu.userId)}
            onToggleTrustedViewer={sharedFolderEnabled && !targetIsSelf ? toggleTrustedViewer : undefined}
            showModMute={showModMute}
            modMuted={signaling.mutedSoundboards.includes(userMenu.userId)}
            onKickFromRoom={kickFromRoom}
            onKickFromSpace={kickFromSpace}
            onBan={banUser}
            onToggleLocalMute={toggleSoundboardMuteForUser}
            onToggleVoiceMute={togglePeerMuteByUserId}
            onToggleModMute={toggleSoundboardMute}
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

      {browseTarget && (
        <Suspense fallback={null}>
          <SharedFolderBrowser
            key={browseTarget.userId}
            title={`${browseTarget.name}'s shared folder`}
            load={() => fileTransfers.loadCatalog(browseTarget.userId)}
            onDownload={(items, label) => fileTransfers.download(browseTarget.userId, browseTarget.name, items, label)}
            poll={windowFocused}
            onClose={() => setBrowseTarget(null)}
          />
        </Suspense>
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
            <button className="btn btn--primary" onClick={acceptIncomingOffer}>Accept</button>
          </div>
        </Modal>
      )}

      <TransferTray
        transfers={fileTransfers.transfers}
        onCancel={fileTransfers.cancel}
        onDismiss={fileTransfers.dismiss}
        onShowInFolder={fileTransfers.showInFolder}
        onRetry={fileTransfers.retry}
      />

      <UpdateCard
        status={appUpdate.status}
        version={appUpdate.version}
        percent={appUpdate.percent}
        error={appUpdate.error}
        releaseNotes={appUpdate.releaseNotes}
        onDownload={appUpdate.download}
        onInstall={appUpdate.install}
        onDismiss={appUpdate.dismiss}
      />

      {(onboardingNeeded || spaceSetup) && (
        <Suspense fallback={null}>
          <SpaceSetupModal
            needsName={onboardingNeeded}
            initialAction={spaceSetup ?? 'create'}
            onSubmit={handleSpaceSetup}
            onClose={onboardingNeeded ? undefined : () => setSpaceSetup(null)}
          />
        </Suspense>
      )}

      {createOpen && (
        <Suspense fallback={null}>
          <RoomModal onSubmit={createRoom} onClose={() => setCreateOpen(false)} />
        </Suspense>
      )}

      {roomSettingsRoom && (() => {
        const room = roomSettingsRoom;
        const inThisRoom = room.id === currentRoomId;
        return (
          <Suspense fallback={null}>
            <RoomSettingsModal
              room={room}
              occupancy={users.filter((u) => u.roomId === room.id).length + (inThisRoom ? 1 : 0)}
              canManage={canManageRoom(room)}
              canModerate={amOwner || (amModerator && inThisRoom)}
              canLock={canLockRoom(room.id)}
              isLive={signaling.status === 'connected'}
              locked={signaling.lockedRooms.includes(room.id)}
              onUpdate={(patch) => updateRoom(room.id, patch)}
              onToggleLock={(locked) => toggleRoomLock(room.id, locked)}
              onToggleFeature={(feature, enabled) => setRoomFeature(room.id, feature, enabled)}
              onClearChat={() => clearRoomChat(room.id)}
              onDelete={() => deleteRoom(room.id)}
              onClose={() => setRoomSettingsTarget(null)}
            />
          </Suspense>
        );
      })()}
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
          initialSectionId={settingsInitialSectionId}
          hasCamera={hasCamera}
          cameraOn={mesh.cameraEnabled}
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
          inputDevices={devices.inputs}
          videoInputDevices={devices.videoInputs}
          outputDevices={devices.outputs}
          inputDeviceId={inputDeviceId}
          onChangeInputDevice={applyInputDevice}
          launchOnStartup={launchOnStartup}
          onChangeLaunchOnStartup={applyLaunchOnStartup}
          alwaysOnTop={alwaysOnTop}
          onChangeAlwaysOnTop={applyAlwaysOnTop}
          rememberWindowBounds={rememberWindowBounds}
          onChangeRememberWindowBounds={applyRememberWindowBounds}
          onResetLayout={handleResetLayout}
          customSfxSlots={customSfxSlots}
          customSfxBusySlot={customSfxBusySlot}
          customSfxError={customSfxError}
          onChooseCustomSfx={chooseCustomSfxFile}
          onResetCustomSfx={resetCustomSfxSlot}
          onPreviewCustomSfx={previewCustomSfxSlot}
          onImportSpaces={importSpaces}
          userColors={userColors}
          onResetPeerVolumes={() => {
            resetPeerVolumes();
            resetPeerScreenVolumes();
          }}
          soundboardIconsEnabled={soundboardIconsShown}
          onChangeSoundboardIconsEnabled={applySoundboardIconsEnabled}
          soundboardLabelsEnabled={soundboardLabelsShown}
          onChangeSoundboardLabelsEnabled={applySoundboardLabelsEnabled}
          soundboardOwnClips={soundboardLibrary.ownClips}
          soundboardGroups={soundboardLibrary.groups}
          soundboardActiveClipCount={soundboardLibrary.activeClipCount}
          onAddSoundboardFiles={soundboardLibrary.addFiles}
          onAddSoundboardFilesFromPaths={soundboardLibrary.addFilesFromPaths}
          isAddingSoundboardFiles={soundboardLibrary.isAddingFiles}
          onRemoveSoundboardClip={soundboardLibrary.removeClip}
          soundboardAddError={soundboardLibrary.addError}
          onCreateSoundboardGroup={soundboardLibrary.createGroup}
          onRenameSoundboardGroup={soundboardLibrary.renameGroup}
          onDeleteSoundboardGroup={(id) => {
            soundboardLibrary.deleteGroup(id);
            if (midiLearnTarget === groupId(id)) setMidiLearnTarget(null);
            if (id in soundboardGroupHotkeys) {
              const nextKeys = { ...soundboardGroupHotkeys };
              delete nextKeys[id];
              applySoundboardGroupHotkeys(nextKeys);
            }
            if (id in soundboardGroupMidiNotes) {
              const nextMidi = { ...soundboardGroupMidiNotes };
              delete nextMidi[id];
              applySoundboardGroupMidiNotes(nextMidi);
            }
          }}
          onSetSoundboardClipShared={soundboardLibrary.setClipShared}
          onSetSoundboardGroupShared={soundboardLibrary.setGroupShared}
          onMoveSoundboardClip={soundboardLibrary.moveClip}
          onReorderSoundboardGroup={soundboardLibrary.reorderGroup}
          soundboardHotkeys={soundboardHotkeys}
          onChangeSoundboardHotkeys={applySoundboardHotkeys}
          soundboardMidiNotes={soundboardMidiNotes}
          onChangeSoundboardMidiNotes={applySoundboardMidiNotes}
          soundboardGroupHotkeys={soundboardGroupHotkeys}
          onChangeSoundboardGroupHotkeys={applySoundboardGroupHotkeys}
          soundboardGroupMidiNotes={soundboardGroupMidiNotes}
          onChangeSoundboardGroupMidiNotes={applySoundboardGroupMidiNotes}
          midiAvailable={midiStatus.available}
          midiDeviceCount={midiStatus.deviceCount}
          midiLearnTarget={midiLearnTarget}
          onChangeMidiLearnTarget={setMidiLearnTarget}
          soundboardActiveOwnClips={soundboardLibrary.activeOwnClips}
          onRenameSoundboardClip={soundboardLibrary.renameClip}
          onSetSoundboardClipIcon={soundboardLibrary.setClipIcon}
          onSetSoundboardClipColor={soundboardLibrary.setClipColor}
          soundboardActionError={soundboardLibrary.actionError}
          chatHistoryPersist={chatHistoryPersist}
          onChangeChatHistoryPersist={(on) => { applyChatHistoryPersist(on); if (!on) clearChatView(); }}
          onClearChatHistory={clearChatView}
          chatTtsEnabled={chatTtsEnabled}
          onChangeChatTtsEnabled={applyChatTtsEnabled}
          voicePreference={localVoicePreference}
          onChangeVoicePreference={applyVoicePreference}
          analyserNode={mesh.analyserNode}
          onClose={() => { setSettingsOpen(false); setSettingsInitialTab('profile'); setSettingsInitialSectionId(undefined); }}
          avatarDataUrl={localAvatarUrl}
          selfColor={selfColor}
          onChangeAvatar={handleSaveAvatar}
          accentColor={localAccentColor}
          onChangeAccent={handleSaveAccent}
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
            sharedFoldersOff={isLive ? signaling.sharedFoldersOff : space.sharedFoldersOff ?? false}
            onToggleSharedFoldersOff={setSpaceSharedFoldersOff}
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
              const trimmed = name.trim();
              // Case-SENSITIVE, like the server's record and like the `welcome`
              // re-sync that compares against it: folding case here dropped the
              // send for a capitalisation-only rename, which the re-sync then
              // reverted on the next join.
              const isRename = space.name.trim() !== trimmed;
              const live = signaling.status === 'connected' && oldSpaceId === currentSpaceId;

              updateSpaceSettings(oldSpaceId, name, url, secret);
              if (!isRename) return;
              if (live) {
                signaling.send({ type: 'rename-space', spaceId: oldSpaceId, newSpaceName: trimmed });
              } else {
                // Nowhere to send it yet. Deliberately NOT marked on the live
                // path too: that would re-push on every later reconnect.
                setPendingSpaceName(oldSpaceId, trimmed);
              }
            }}
            onClose={() => setSpaceSettingsTarget(null)}
            onDeleteSpace={(id) => {
              deleteSpace(id);
              setSpaceSettingsTarget(null);
            }}
          />
          </Suspense>
        );
      })()}
    </div>
  );
}
