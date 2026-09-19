import type { SpaceInfo, SpacePresence } from '@chickadee/shared';
import type { CustomSfxSlot, CustomStatus } from '@chickadee/shared';
import type { MediaDeviceOption } from '../../hooks/useMediaDevices';

export type TabId = 'profile' | 'audio' | 'video' | 'sfx' | 'chat' | 'reactions' | 'files' | 'notifications' | 'ui' | 'app' | 'keybindings' | 'soundboard' | 'connection';

export interface SearchEntry {
  label: string;
  description?: string;
  tab: TabId;
  sectionId?: string;
  keywords: string[];
}

export interface SettingsModalProps {
  inputDevices: MediaDeviceOption[];
  outputDevices: MediaDeviceOption[];
  videoInputDevices: MediaDeviceOption[];
  onResetLayout: () => void;
  /** Which toggle-group slots currently play a local custom sound instead of the built-in cue. */
  customSfxSlots: CustomSfxSlot[];
  customSfxBusySlot: CustomSfxSlot | null;
  /** Transient error from a failed pick (auto-clears). */
  customSfxError: string | null;
  onChooseCustomSfx: (slot: CustomSfxSlot) => void;
  onResetCustomSfx: (slot: CustomSfxSlot) => void;
  onPreviewCustomSfx: (slot: CustomSfxSlot) => void;
  /** Clears every saved per-person voice AND screen-audio level, live maps included. */
  onResetPeerVolumes: () => void;
  /** Everyone this Space knows, for the accent colors of the names the File Sharing lists show. */
  spacePresence: SpacePresence[];
  /** Restores Spaces from a backup through useSpaces, the single writer, so the live list updates too. */
  onImportSpaces: (spaces: SpaceInfo[]) => void;
  midiAvailable: boolean;
  midiDeviceCount: number;
  /** Which binding id is capturing the next pad press, or null. One target for every family. */
  midiLearnTarget: string | null;
  onChangeMidiLearnTarget: (id: string | null) => void;
  initialTab?: string;
  initialSectionId?: string;


  /** Empty the live chat buffer alongside the stored logs. */
  onClearChatHistory: () => void;
  analyserNode: AnalyserNode | null;
  onClose: () => void;
  selfColor: string;
  /** The applied custom status line, or null when none is set. */
  customStatus: CustomStatus | null;
  /** Local-only auto-clear deadline (epoch ms), or null for never. */
  customStatusExpiresAt: number | null;
  recentStatuses: CustomStatus[];
  onRemoveRecentStatus: (status: CustomStatus) => void;
  onApplyCustomStatus: (status: CustomStatus | null, expiresAt: number | null) => void;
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
