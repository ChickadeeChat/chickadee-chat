import type {
  CustomSfxSlot,
  CustomStatus,
  SoundboardCategory,
  SoundboardIconName,
  SoundboardLibraryClip,
} from '@chickadee/shared';
import type { MediaDeviceOption } from '../../hooks/useMediaDevices';

export type TabId = 'profile' | 'audio' | 'video' | 'sfx' | 'chat' | 'reactions' | 'ui' | 'app' | 'keybindings' | 'soundboard' | 'connection';

export interface SearchEntry {
  label: string;
  description?: string;
  tab: TabId;
  sectionId?: string;
  keywords: string[];
}

export interface SettingsModalProps {
  displayName: string;
  onChangeName: (name: string) => void;
  noiseSuppression: boolean;
  onChangeNoiseSuppression: (on: boolean) => void;
  echoCancellation: boolean;
  onChangeEchoCancellation: (on: boolean) => void;
  autoGainControl: boolean;
  onChangeAutoGainControl: (on: boolean) => void;
  inputDevices: MediaDeviceOption[];
  outputDevices: MediaDeviceOption[];
  inputDeviceId: string;
  onChangeInputDevice: (id: string) => void;
  outputDeviceId: string;
  onChangeOutputDevice: (id: string) => void;
  uiAccentColor: string;
  onChangeUiAccentColor: (color: string) => void;
  launchOnStartup: boolean;
  onChangeLaunchOnStartup: (on: boolean) => void;
  alwaysOnTop: boolean;
  onChangeAlwaysOnTop: (on: boolean) => void;
  rememberWindowBounds: boolean;
  onChangeRememberWindowBounds: (on: boolean) => void;
  onResetWindowPosition: () => void;
  sfxEnabled: boolean;
  onChangeSfxEnabled: (on: boolean) => void;
  sfxVolume: number;
  onChangeSfxVolume: (vol: number) => void;
  /** The arrival cue (historic key name — it used to cover both directions). */
  sfxJoinLeaveEnabled: boolean;
  onChangeSfxJoinLeaveEnabled: (on: boolean) => void;
  sfxLeaveEnabled: boolean;
  onChangeSfxLeaveEnabled: (on: boolean) => void;
  sfxMuteEnabled: boolean;
  onChangeSfxMuteEnabled: (on: boolean) => void;
  sfxMuteOtherEnabled: boolean;
  onChangeSfxMuteOtherEnabled: (on: boolean) => void;
  sfxTransmitEnabled: boolean;
  onChangeSfxTransmitEnabled: (on: boolean) => void;
  sfxChatEnabled: boolean;
  onChangeSfxChatEnabled: (on: boolean) => void;
  sfxDeafenEnabled: boolean;
  onChangeSfxDeafenEnabled: (on: boolean) => void;
  sfxModerationEnabled: boolean;
  onChangeSfxModerationEnabled: (on: boolean) => void;
  sfxSpotlightEnabled: boolean;
  onChangeSfxSpotlightEnabled: (on: boolean) => void;
  sfxScreenShareEnabled: boolean;
  onChangeSfxScreenShareEnabled: (on: boolean) => void;
  sfxTransferEnabled: boolean;
  onChangeSfxTransferEnabled: (on: boolean) => void;
  sfxConnectionEnabled: boolean;
  onChangeSfxConnectionEnabled: (on: boolean) => void;
  /** Which of the 11 toggle-group slots currently play a local custom sound instead of the built-in cue. */
  customSfxSlots: CustomSfxSlot[];
  customSfxBusySlot: CustomSfxSlot | null;
  /** Transient error from a failed pick (auto-clears). */
  customSfxError: string | null;
  onChooseCustomSfx: (slot: CustomSfxSlot) => void;
  onResetCustomSfx: (slot: CustomSfxSlot) => void;
  onPreviewCustomSfx: (slot: CustomSfxSlot) => void;
  /** File sharing: auto-accept transfers from the trusted-users list. */
  autoAcceptUsers: { userId: string; displayName: string }[];
  onRemoveTrustedUser: (userId: string) => void;
  /** Show the control-bar Soundboard button; ANDed with soundboardEnabled. */
  /** Show/allow the bundled preset clips; off = only your own custom clips. */
  /** Custom (user-added) clips specifically — playing, hearing, adding, and syncing all gate on this; presets unaffected. */
  /** Show sounds shared by other users in the soundboard panel; presentational only. */
  /** Show icons on soundboard tiles; off centres the label instead. Presentational only. */
  soundboardIconsEnabled: boolean;
  onChangeSoundboardIconsEnabled: (on: boolean) => void;
  /** Show text labels on soundboard tiles; off centres the icon instead. Presentational only. */
  soundboardLabelsEnabled: boolean;
  onChangeSoundboardLabelsEnabled: (on: boolean) => void;
  /** Replace a tile's icon or label with its trigger key. Presentational only; own bound clips only. */
  soundboardOwnClips: SoundboardLibraryClip[];
  soundboardCategories: SoundboardCategory[];
  soundboardActiveClipCount: number;
  onAddSoundboardFiles: (categoryId?: string) => void;
  onAddSoundboardFilesFromPaths: (paths: string[], categoryId?: string) => void;
  isAddingSoundboardFiles: boolean;
  onRemoveSoundboardClip: (hash: string) => void;
  soundboardAddError: string | null;
  onCreateSoundboardCategory: (name: string) => void;
  onRenameSoundboardCategory: (id: string, name: string) => void;
  /** Set a clip's tile icon, or `null` to clear it. Advertised to peers. */
  onSetSoundboardClipIcon: (hash: string, icon: SoundboardIconName | null) => void;
  /** Set a clip's custom tile accent color, or `null`/`''` to clear it (local-only). */
  onSetSoundboardClipColor: (hash: string, color: string | null) => void;
  onDeleteSoundboardCategory: (id: string) => void;
  /** Advertise or retract ONE clip; the category toggle is the bulk arm of the same switch. */
  onSetSoundboardClipShared: (hash: string, shared: boolean) => void;
  onSetSoundboardCategoryShared: (id: string, shared: boolean) => void;
  onMoveSoundboardClip: (hash: string, categoryId: string, beforeHash: string | null) => void;
  /** Reposition a category. Order decides which hotkey positions its clips occupy (see activeClips). */
  onReorderSoundboardCategory: (id: string, beforeId: string | null) => void;
  /** Positional trigger bindings — index N fires the Nth active clip (see activeClips' ordering contract). */
  soundboardHotkeys: string[];
  onChangeSoundboardHotkeys: (keys: string[]) => void;
  soundboardMidiNotes: (number | null)[];
  onChangeSoundboardMidiNotes: (notes: (number | null)[]) => void;
  midiAvailable: boolean;
  midiDeviceCount: number;
  midiLearnPosition: number | null;
  onChangeMidiLearnPosition: (position: number | null) => void;
  /** Active clips in display order, for each position's live 'currently plays' label. */
  soundboardActiveOwnClips: SoundboardLibraryClip[];
  onRenameSoundboardClip: (hash: string, name: string) => void;
  soundboardActionError: string | null;
  initialTab?: string;


  /** Total stage-stream upload budget in Mbps (0 = unlimited). */
  /** Master chat switch; off excludes this client from text chat entirely. */
  chatHistoryPersist: boolean;
  onChangeChatHistoryPersist: (on: boolean) => void;
  /** Empty the live chat buffer alongside the stored logs. */
  onClearChatHistory: () => void;
  sidebarWidthScale: number;
  onChangeSidebarWidthScale: (scale: number) => void;
  chatTtsEnabled: boolean;
  onChangeChatTtsEnabled: (on: boolean) => void;
  /** Show the control-bar React button; ANDed with reactionsEnabled. */
  voicePreference: string;
  onChangeVoicePreference: (id: string) => void;
  analyserNode: AnalyserNode | null;
  onClose: () => void;
  avatarDataUrl: string | null;
  selfColor: string;
  onChangeAvatar: (dataUrl: string | null) => void;
  /** Chosen accent color (`#rrggbb`), or '' for auto-assigned. */
  accentColor: string;
  onChangeAccent: (color: string) => void;
  /** The applied custom status line, or null when none is set. */
  customStatus: CustomStatus | null;
  /** Local-only auto-clear deadline (epoch ms), or null for never. */
  customStatusExpiresAt: number | null;
  recentStatuses: CustomStatus[];
  onRemoveRecentStatus: (status: CustomStatus) => void;
  onApplyCustomStatus: (status: CustomStatus | null, expiresAt: number | null) => void;
  /** Whether used statuses are recorded into the recents chips at all. */
  rememberRecentStatuses: boolean;
  onChangeRememberRecentStatuses: (on: boolean) => void;
  hasCamera?: boolean;
  /** Live signaling connection state, for the Connection tab's status row. */
  signalingStatus: string;
  /** The signaling endpoint currently in use ('' before the first attempt). */
  signalingEndpoint: string;
  /** True when connected to something other than the first-choice endpoint. */
  signalingUsingFallback: boolean;
  /**
   * How many backup servers the active Space has. The list itself is edited in
   * Space Settings (it is owner-managed and synced to every member) — this tab
   * only reports whether one exists, since a per-user list would let members
   * fail over to different servers and lose each other.
   */
  spaceFallbackCount: number;
  /** Name of the Space this client is connected to, for the override controls ('' = none). */
  activeSpaceName: string;
  /**
   * The active Space's pinned signaling URL ('' = use the app default). The SAME
   * value the Space Settings field edits — surfaced here too because this is the
   * screen a user opens when the connection is broken, and during an outage it
   * is the only control that still works (it is a purely local write needing no
   * server, unlike the owner-managed backup list, which live-sends).
   */
  activeSpaceSignalingUrl: string;
  onChangeActiveSpaceSignalingUrl: (url: string) => void;
}
