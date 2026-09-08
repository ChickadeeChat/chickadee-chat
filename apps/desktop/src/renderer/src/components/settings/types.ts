import type { SpaceInfo } from '@chickadee/shared';
import type {
  CustomSfxSlot,
  CustomStatus,
  SoundboardGroup,
  SoundboardIconName,
  SoundboardLibraryClip,
} from '@chickadee/shared';
import type { MediaDeviceOption } from '../../hooks/useMediaDevices';

export type TabId = 'profile' | 'audio' | 'video' | 'sfx' | 'chat' | 'reactions' | 'notifications' | 'ui' | 'app' | 'keybindings' | 'soundboard' | 'connection';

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
  videoInputDevices: MediaDeviceOption[];
  inputDeviceId: string;
  onChangeInputDevice: (id: string) => void;
  launchOnStartup: boolean;
  onChangeLaunchOnStartup: (on: boolean) => void;
  alwaysOnTop: boolean;
  onChangeAlwaysOnTop: (on: boolean) => void;
  rememberWindowBounds: boolean;
  onChangeRememberWindowBounds: (on: boolean) => void;
  onResetWindowPosition: () => void;
  /** Which of the 11 toggle-group slots currently play a local custom sound instead of the built-in cue. */
  customSfxSlots: CustomSfxSlot[];
  customSfxBusySlot: CustomSfxSlot | null;
  /** Transient error from a failed pick (auto-clears). */
  customSfxError: string | null;
  onChooseCustomSfx: (slot: CustomSfxSlot) => void;
  onResetCustomSfx: (slot: CustomSfxSlot) => void;
  onPreviewCustomSfx: (slot: CustomSfxSlot) => void;
  onRemoveTrustedUser: (userId: string) => void;
  /** Clears every saved per-person voice AND screen-audio level, live maps included. */
  onResetPeerVolumes: () => void;
  /** Restores Spaces from a backup through useSpaces, the single writer, so the live list updates too. */
  onImportSpaces: (spaces: SpaceInfo[]) => void;
  /** Show icons on soundboard tiles; off centres the label instead. Presentational only. */
  soundboardIconsEnabled: boolean;
  onChangeSoundboardIconsEnabled: (on: boolean) => void;
  /** Show text labels on soundboard tiles; off centres the icon instead. Presentational only. */
  soundboardLabelsEnabled: boolean;
  onChangeSoundboardLabelsEnabled: (on: boolean) => void;
  /** Replace a tile's icon or label with its trigger key. Presentational only; own bound clips only. */
  soundboardOwnClips: SoundboardLibraryClip[];
  soundboardGroups: SoundboardGroup[];
  soundboardActiveClipCount: number;
  onAddSoundboardFiles: (groupId?: string) => void;
  onAddSoundboardFilesFromPaths: (paths: string[], groupId?: string) => void;
  isAddingSoundboardFiles: boolean;
  onRemoveSoundboardClip: (hash: string) => void;
  soundboardAddError: string | null;
  onCreateSoundboardGroup: (name: string) => void;
  onRenameSoundboardGroup: (id: string, name: string) => void;
  /** Set a clip's tile icon, or `null` to clear it. Advertised to peers. */
  onSetSoundboardClipIcon: (hash: string, icon: SoundboardIconName | null) => void;
  /** Set a clip's custom tile accent color, or `null`/`''` to clear it. Advertised to peers, so it re-broadcasts the manifest. */
  onSetSoundboardClipColor: (hash: string, color: string | null) => void;
  onDeleteSoundboardGroup: (id: string) => void;
  /** Advertise or retract ONE clip; the group toggle is the bulk arm of the same switch. */
  onSetSoundboardClipShared: (hash: string, shared: boolean) => void;
  onSetSoundboardGroupShared: (id: string, shared: boolean) => void;
  onMoveSoundboardClip: (hash: string, groupId: string, beforeHash: string | null) => void;
  /** Reposition a group. Order decides which hotkey positions its clips occupy (see activeClips). */
  onReorderSoundboardGroup: (id: string, beforeId: string | null) => void;
  /** Positional trigger bindings — index N fires the Nth active clip (see activeClips' ordering contract). */
  soundboardHotkeys: string[];
  onChangeSoundboardHotkeys: (keys: string[]) => void;
  soundboardMidiNotes: (number | null)[];
  onChangeSoundboardMidiNotes: (notes: (number | null)[]) => void;
  soundboardGroupHotkeys: Record<string, string>;
  onChangeSoundboardGroupHotkeys: (keys: Record<string, string>) => void;
  soundboardGroupMidiNotes: Record<string, number | null>;
  onChangeSoundboardGroupMidiNotes: (notes: Record<string, number | null>) => void;
  midiAvailable: boolean;
  midiDeviceCount: number;
  midiLearnPosition: number | null;
  onChangeMidiLearnPosition: (position: number | null) => void;
  midiLearnGroup: string | null;
  onChangeMidiLearnGroup: (groupId: string | null) => void;
  soundboardPanelMidiNote: number | null;
  onChangeSoundboardPanelMidiNote: (note: number | null) => void;
  midiLearnPanel: boolean;
  onChangeMidiLearnPanel: (learning: boolean) => void;
  /** Active clips in display order, for each position's live 'currently plays' label. */
  soundboardActiveOwnClips: SoundboardLibraryClip[];
  onRenameSoundboardClip: (hash: string, name: string) => void;
  soundboardActionError: string | null;
  initialTab?: string;


  /** Master chat switch; off excludes this client from text chat entirely. */
  chatHistoryPersist: boolean;
  onChangeChatHistoryPersist: (on: boolean) => void;
  /** Empty the live chat buffer alongside the stored logs. */
  onClearChatHistory: () => void;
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
  /** The mesh camera is live; the Video tab's preview yields to it rather than opening a second handle. */
  cameraOn?: boolean;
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
