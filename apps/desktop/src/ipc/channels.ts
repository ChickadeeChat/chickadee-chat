import type {
  ChatImageMime,
  CommunityServer,
  CustomSfxSlot,
  PersistedSettings,
  ReportDraft,
  ReportSendError,
  ReportStatus,
  ScreenSource,
  SoundboardEditResult,
  SoundboardExportRequest,
  SoundboardExportResult,
  SoundboardLibrary,
  SoundboardLibraryEdit,
  SoundboardStorageStats,
  SoundboardTrimRange,
  SpaceSnapshot,
  StoredChatMessage,
} from '@chickadee/shared';

/**
 * Type-only, and imported by BOTH main and preload, which is the point. It also
 * gives the two sides a place to share a type across the process seam, instead
 * of preload keeping a hand-copied mirror of one of main's.
 */
/**
 * internet: a port is mapped and this PC's public address is known. lan: mapped, but the router's own
 * outside address is not public (another router or a shared address in front) or none could be learned.
 * unmapped: no router answered or it refused. checking: the router is being asked. off: not running, or mapping is off.
 */
export type HostReach = 'internet' | 'lan' | 'unmapped' | 'checking' | 'off';

/** An exe as Playing status names it; `system` marks a part of Windows, never a game. */
export interface Program {
  path: string;
  name: string;
  system: boolean;
}

/** Every running exe's file name, and the program in front with whether its window covers its monitor. */
export interface PlayingScan {
  running: string[];
  front: (Program & { covers: boolean }) | null;
}

export interface LocalSignalingStatus {
  running: boolean;
  port: number | null;
  /** `wss:` addresses naming this install's certificate (`?fp=`): the address friends use, else the public one, then the IPv6 address while a pinhole is open, then one LAN address. Empty when not running. */
  urls: string[];
  error: string | null;
  reach: HostReach;
  /** open: the router holds a pinhole for this PC's stable IPv6 address, which then rides `urls`; null otherwise. */
  ipv6: 'open' | null;
  /** True once a join from outside every private network reached this run of the server (optional so the not-running status need not name it). */
  outsideJoin?: boolean;
}

/** What this PC's own server holds of a Space it serves, for the record's writer to merge. */
export type ServedSnapshot = { spaceId: string; snap: SpaceSnapshot };

/** `fullMs` is the length of the clip being cut, which decides whether the end edge moved. */
export type TrimProfile = SoundboardTrimRange & { fullMs: number };

/**
 * The two ingest profiles differ only in the channel/bitrate pair, on whether the
 * file ever leaves this machine. A trim is the third: it re-cuts a soundboard clip
 * that is already in the cache.
 */
export type TranscodeProfile = 'soundboard' | 'sfx' | TrimProfile;

export type TextEditAction = 'cut' | 'copy' | 'paste' | 'replace-misspelling' | 'add-to-dictionary';

/** PNG data URLs of the Mute and Deafen glyphs on the taskbar thumbnail and the tray, inked for a dark and a light taskbar. */
export type ThumbarIcons = Record<'dark' | 'light', Record<'mic' | 'micOff' | 'headphones' | 'headphoneOff', string>>;

/** What main hands preload as JSON on `--chickadee-config=` argv. */
export interface AppConfig {
  iceServers: RTCIceServer[];
  appVersion: string;
  /** Host names of the update feed, the voice pack, problem reports and the community server list; '' = that feature is off in this build. */
  updateHost: string;
  voicePackHost: string;
  reportHost: string;
  communityListHost: string;
}

export interface ChatImageStorageStats {
  bytes: number;
  count: number;
}

/**
 * One resolved key binding. `id` is the app-wide binding id: an action's
 * settings key, `position:N` or `group:<id>`: the same space MIDI notes
 * resolve into, so both input paths name the same thing.
 */
export interface KeyBinding {
  id: string;
  /** An Electron accelerator. An unbound binding is simply absent from the list. */
  key: string;
  /** False registers the focused path only: "trigger while other apps are focused", off. */
  global: boolean;
}

/**
 * The one thing main reports about a key. It carries no mode: hold-vs-toggle is
 * the renderer's, so a pad and a key reach one dispatch and mean the same by it.
 */
export interface KeybindEdge {
  id: string;
  edge: 'press' | 'release';
}

/** Why main refuses a folder as the shared folder. */
export type ShareRootRefusal = 'not-absolute' | 'drive-root' | 'home' | 'system' | 'app-data' | 'overlap-downloads';

export interface SharedFolderSkipCounts {
  hidden: number;
  /** Symlinks and junctions: never followed, never listed. */
  links: number;
  system: number;
  cloud: number;
  /** Names a catalog path cannot carry honestly, or files that vanished mid-scan. */
  invalid: number;
}

export interface SharedFolderStatus {
  /** `ready` = on, with a folder that passes the guard. Counts arrive with the first scan. */
  state: 'off' | 'no-folder' | 'ready' | 'error';
  path: string;
  error?: ShareRootRefusal | 'missing' | 'unreadable';
  warning?: 'broad';
  scan?: { files: number; bytes: number; truncated: boolean; skipped: SharedFolderSkipCounts; scannedAt: number };
}

export type SharedFolderChoice =
  | { ok: true; path: string; warning?: 'broad'; catalog: Uint8Array }
  | { ok: false; reason: ShareRootRefusal | 'unreadable' };

/** `unchanged`: the caller already holds this revision, so nothing needs to travel. */
export type SharedFolderCatalog = { rev: string; bytes: Uint8Array } | { rev: string; unchanged: true };

/** One installed Windows OneCore voice; `id` is opaque and goes back to `tts-synthesize`. */
export interface TtsVoice {
  id: string;
  lang: string;
  gender: 'male' | 'female';
}

/** One clause for Kitten: the phonemes to render and the text length that picks the voice's style row. */
export interface KittenChunk {
  phonemes: string;
  /**
   * The clause's characters in the normalized text with its closing mark, as Kitten measures its own chunk
   * text: it picks a voice's style row by that length, and one character off changes the pacing (~12%).
   */
  length: number;
}

/** `bytes` is the whole pack; `received` is what has landed or streamed so far. */
export interface VoicePackStatus {
  state: 'missing' | 'downloading' | 'ready';
  bytes: number;
  received: number;
  error?: string;
}

/** Speak for me's voice pack and engine, owned by main; `failed` holds until the next load is asked for. */
export interface SpeechStatus {
  pack: VoicePackStatus;
  engine: 'idle' | 'loading' | 'loaded' | 'failed';
}

export type DownloadFolderChoice = { ok: true; path: string } | { ok: false; reason: 'overlap-share' | 'protected' };

/** The whole update state, owned by main; null is idle. */
export interface UpdateSnapshot {
  status: 'checking' | 'not-available' | 'error' | 'available' | 'downloading' | 'downloaded';
  version: string | null;
  releaseNotes: string | null;
  error: string | null;
}

/**
 * Every `ipcRenderer.invoke` channel, with its arguments and its resolved value.
 *
 * Both sides of the process seam derive from this and the two tables below:
 * preload calls through `invoker()` and main registers through `handleInvoke()`,
 * so a renamed channel, a changed argument or a changed return is a compile
 * error on both sides at once.
 */
export interface InvokeChannels {
  'chickadee:save-settings': (partial: Partial<PersistedSettings>) => Promise<void>;
  'chickadee:write-clipboard': (text: string) => Promise<void>;
  /** Read only as the join dialog opens, to fill in an invite code copied before it. */
  'chickadee:read-clipboard': () => Promise<string>;
  /** The chickadee-chat:// invite link this launch or a later one was opened with, handed over once. */
  'chickadee:take-invite-link': () => Promise<string | null>;
  /**
   * Native edit on the focused field, so input/paste events, maxLength and undo behave as with the keyboard.
   * `text` is the suggestion for replace-misspelling and the word for add-to-dictionary.
   */
  'chickadee:edit': (action: TextEditAction, text?: string) => Promise<void>;
  'chickadee:relaunch': () => Promise<void>;

  /** null when the list could not be fetched. */
  'chickadee:community-servers': () => Promise<CommunityServer[] | null>;

  'chickadee:report-status': () => Promise<ReportStatus>;
  /** True once per new crash dump: the call marks it announced. */
  'chickadee:report-take-crash': () => Promise<boolean>;
  /** Writes the scrubbed bundle to a temp folder and opens it in Explorer; null when it could not. */
  'chickadee:report-preview': (draft: ReportDraft) => Promise<string | null>;
  'chickadee:report-send': (draft: ReportDraft) => Promise<{ id: string } | { error: ReportSendError }>;
  /** Deletes what `report-preview` wrote: it holds an unscrubbed crash dump. */
  'chickadee:report-discard': () => Promise<void>;

  'chickadee:get-screen-sources': () => Promise<ScreenSource[]>;
  'chickadee:set-share-source': (
    sourceId: string,
    audio: boolean,
  ) => Promise<'process' | 'system' | 'none'>;
  'chickadee:stop-screen-audio-capture': () => Promise<void>;
  'chickadee:playing-scan': () => Promise<PlayingScan>;
  /** The program behind a desktopCapturer window source id. */
  'chickadee:window-program': (sourceId: string) => Promise<Program | null>;
  /** Browse for an exe; null when cancelled. */
  'chickadee:pick-program': () => Promise<Program | null>;

  'chickadee:chat-history-load': (spaceId: string, roomId: string) => Promise<{ messages: StoredChatMessage[]; seenAt?: number }>;
  'chickadee:chat-history-load-whispers': (spaceId: string) => Promise<Record<string, { messages: StoredChatMessage[]; seenAt?: number }>>;
  /** No scope clears everything; `'whispers'` every whisper thread of every Space. */
  'chickadee:chat-history-clear': (scope?: { spaceId: string; roomId?: string } | 'whispers') => Promise<void>;
  'chickadee:chat-history-stats': () => Promise<{ bytes: number; rooms: number }>;

  // The chat image cache (main/contentCache.ts, as the soundboard's is).
  // `store` is the local-ingest path (main hashes and names the file); the
  // begin/write/end/abort quartet is the P2P receive path.
  'chickadee:chat-image-store': (bytes: Uint8Array, mime: ChatImageMime) => Promise<string | null>;
  'chickadee:chat-image-has-many': (items: { hash: string; mime: ChatImageMime }[]) => Promise<boolean[]>;
  'chickadee:chat-image-read': (hash: string, mime: ChatImageMime) => Promise<Uint8Array | null>;
  'chickadee:chat-image-begin-write': (hash: string, mime: ChatImageMime) => Promise<boolean>;
  'chickadee:chat-image-write-chunk': (hash: string, chunk: Uint8Array) => Promise<void>;
  'chickadee:chat-image-end-write': (hash: string) => Promise<void>;
  'chickadee:chat-image-abort-write': (hash: string) => Promise<void>;
  'chickadee:chat-image-storage-stats': () => Promise<ChatImageStorageStats>;
  'chickadee:chat-image-clear': () => Promise<ChatImageStorageStats>;
  'chickadee:chat-image-save-as': (hash: string, mime: ChatImageMime) => Promise<void>;
  // Via main so the renderer needs no clipboard-write permission, which
  // GRANTED_PERMISSIONS deliberately does not grant.
  'chickadee:copy-image': (dataUrl: string) => Promise<void>;

  'chickadee:begin-file-save': (transferId: string, suggestedName: string) => Promise<string | null>;
  'chickadee:write-file-chunk': (transferId: string, chunk: Uint8Array) => Promise<void>;
  'chickadee:end-file-save': (transferId: string) => Promise<string>;
  'chickadee:abort-file-save': (transferId: string) => Promise<void>;
  'chickadee:show-file-in-folder': (transferId: string) => Promise<void>;
  'chickadee:begin-batch-save': (batchId: string) => Promise<string | null>;
  'chickadee:choose-download-directory': () => Promise<DownloadFolderChoice | null>;
  'chickadee:download-directory': () => Promise<string>;
  'chickadee:export-settings': (json: string, identity: boolean) => Promise<string | null>;
  'chickadee:import-settings': () => Promise<string | null>;
  'chickadee:authorize-auto-batch': (batchId: string) => Promise<string | null>;
  'chickadee:begin-auto-save': (transferId: string, suggestedName: string) => Promise<string | null>;
  'chickadee:begin-batch-file-save': (
    batchId: string,
    fileTransferId: string,
    suggestedName: string,
    relDir?: string,
  ) => Promise<string | null>;
  'chickadee:release-batch': (batchId: string) => Promise<void>;
  'chickadee:save-free-space': (id: string) => Promise<number | null>;
  'chickadee:shared-folder-choose': () => Promise<SharedFolderChoice | null>;
  'chickadee:shared-folder-status': (scan: boolean) => Promise<SharedFolderStatus>;
  'chickadee:shared-folder-catalog': (ifRev?: string) => Promise<SharedFolderCatalog | null>;
  'chickadee:shared-folder-open': (path: string, size: number) => Promise<string | null>;
  'chickadee:shared-folder-read': (handle: string, offset: number, length: number) => Promise<Uint8Array>;
  'chickadee:shared-folder-close': (handle: string) => Promise<void>;

  'chickadee:soundboard-add-files': (
    groupId?: string,
    activate?: boolean,
  ) => Promise<{ errors: string[]; capped: number }>;
  'chickadee:soundboard-add-files-from-paths': (
    paths: string[],
    groupId?: string,
    activate?: boolean,
  ) => Promise<{ errors: string[]; capped: number }>;
  'chickadee:soundboard-list-library': () => Promise<SoundboardLibrary>;
  'chickadee:soundboard-edit': (edit: SoundboardLibraryEdit) => Promise<SoundboardEditResult>;
  'chickadee:soundboard-trim-clip': (
    hash: string,
    range: SoundboardTrimRange,
  ) => Promise<{ ok: true } | { ok: false; error: 'invalid' | 'duplicate' | 'failed' }>;
  'chickadee:soundboard-cache-has-many': (hashes: string[]) => Promise<boolean[]>;
  'chickadee:soundboard-cache-read': (hash: string) => Promise<Uint8Array | null>;
  'chickadee:soundboard-cache-begin-write': (hash: string) => Promise<boolean>;
  'chickadee:soundboard-cache-write-chunk': (hash: string, chunk: Uint8Array) => Promise<void>;
  'chickadee:soundboard-cache-end-write': (hash: string) => Promise<void>;
  'chickadee:soundboard-cache-abort-write': (hash: string) => Promise<void>;
  'chickadee:soundboard-storage-stats': () => Promise<SoundboardStorageStats>;
  'chickadee:soundboard-clear-synced': () => Promise<SoundboardStorageStats>;
  /** null when cancelled or there is nothing to export. */
  'chickadee:soundboard-export': (request: SoundboardExportRequest) => Promise<SoundboardExportResult | null>;

  'chickadee:custom-sfx-choose': (
    slot: CustomSfxSlot,
  ) => Promise<{ durationMs: number } | { error: string } | null>;
  'chickadee:custom-sfx-reset': (slot: CustomSfxSlot) => Promise<void>;
  'chickadee:custom-sfx-list': () => Promise<CustomSfxSlot[]>;
  'chickadee:custom-sfx-read': (slot: CustomSfxSlot) => Promise<Uint8Array | null>;

  'chickadee:tts-voices': () => Promise<TtsVoice[]>;
  /** WAV bytes; null for nothing to say or an engine failure. */
  'chickadee:tts-synthesize': (text: string, voiceId: string, pitch: number, rate: number) => Promise<Uint8Array | null>;

  'chickadee:speech-status': () => Promise<SpeechStatus>;
  /** False unless the voice pack is ready and the speech host loaded it. */
  'chickadee:speech-load': () => Promise<boolean>;
  /** One chunk per clause; empty when not loaded or on an error. */
  'chickadee:speech-prepare': (text: string) => Promise<KittenChunk[]>;
  /** 24 kHz mono samples; null when not loaded, for a bad argument or on an error. */
  'chickadee:speech-render': (phonemes: string, length: number, voice: string, rate: number) => Promise<Float32Array | null>;
  'chickadee:speech-unload': () => Promise<void>;

  /** Both report through `speech-status-changed`; remove stops the engine first. */
  'chickadee:voice-pack-download': () => Promise<void>;
  'chickadee:voice-pack-remove': () => Promise<void>;

  /** True when a global binding has no keyboard hook, so it fires only while the window is focused. */
  'chickadee:set-keybinds': (bindings: KeyBinding[]) => Promise<boolean>;

  /** Answers once main has caught up with the settings saved before the call, so a Space just marked hosted reads as started or failed. */
  'chickadee:local-signaling-status': () => Promise<LocalSignalingStatus>;

  /** What the router would allow a Space hosted here, read-only; 'checking' never comes back. */
  'chickadee:local-signaling-probe': () => Promise<HostReach>;

  /** Makes the asking renderer the served records' writer and answers every served Space as this PC's own server holds it; a starting renderer asks after subscribing, since changes pushed before then are lost. */
  'chickadee:claim-served-records': () => Promise<ServedSnapshot[]>;

  'chickadee:set-tray-icon': (dataUrl: string, thumbar: ThumbarIcons) => Promise<void>;
  'chickadee:set-tray-state': (state: { room: string | null; muted: boolean; deafened: boolean }) => Promise<void>;
  'chickadee:set-badge': (count: number, dataUrl: string | null) => Promise<void>;

  'chickadee:check-for-updates': () => Promise<void>;
  'chickadee:download-update': () => Promise<void>;
  'chickadee:install-update': () => Promise<void>;
  /** null until an update is found, and in a build that does not update. */
  'chickadee:update-state': () => Promise<UpdateSnapshot | null>;
}

export type InvokeChannel = keyof InvokeChannels;
export type InvokeArgs<C extends InvokeChannel> = Parameters<InvokeChannels[C]>;
export type InvokeResult<C extends InvokeChannel> = Awaited<ReturnType<InvokeChannels[C]>>;

/**
 * Every event main pushes to the renderer, as the listener the renderer passes:
 * main pushes through `pushToRenderer()`, preload subscribes through
 * `subscription()`.
 */
export interface StageWindowState {
  visible: boolean;
  fullScreen: boolean;
}

export interface EventChannels {
  'chickadee:window-visibility': (visible: boolean) => void;
  /** The stage window's state on each change; null once it has closed. */
  'chickadee:stage-window': (state: StageWindowState | null) => void;
  /** Main's context-menu event, which fires only for a right-click the page left unprevented; empty when the point holds no misspelling. */
  'chickadee:context-menu': (misspelled: string, suggestions: string[]) => void;
  /** A use of the toast shown with this id, at most once per toast: a button's index, a click on the toast, or its inline reply's text. */
  'chickadee:notify-action': (id: string, action: number | 'click' | { reply: string }) => void;
  'chickadee:compact-width-changed': (widthPx: number) => void;

  'chickadee:screen-audio-frame': (pcm: Uint8Array) => void;
  'chickadee:screen-audio-capture-ended': () => void;

  'chickadee:chat-image-added': (hash: string) => void;
  'chickadee:chat-image-cleared': () => void;
  'chickadee:shared-folder-changed': () => void;
  'chickadee:local-signaling-changed': (status: LocalSignalingStatus) => void;
  'chickadee:served-snapshots-changed': (batch: ServedSnapshot[]) => void;
  'chickadee:soundboard-manifest-changed': (library: SoundboardLibrary) => void;
  'chickadee:soundboard-cache-added': (hash: string) => void;
  'chickadee:soundboard-cache-cleared': () => void;
  /** Main hands the renderer raw file bytes to decode and encode; it answers on `chickadee:transcode-result` with the same id. */
  'chickadee:transcode-request': (id: number, input: Uint8Array, profile: TranscodeProfile) => void;

  'chickadee:keybind-edge': (edge: KeybindEdge) => void;
  'chickadee:system-idle': (idle: boolean) => void;
  'chickadee:tray-mute': () => void;
  'chickadee:tray-deafen': () => void;
  /** An invite link opened a second launch; the renderer takes it with `take-invite-link`. */
  'chickadee:invite-link': () => void;

  'chickadee:speech-status-changed': (status: SpeechStatus) => void;

  'chickadee:update-changed': (update: UpdateSnapshot) => void;
}

export type EventChannel = keyof EventChannels;
export type EventArgs<C extends EventChannel> = Parameters<EventChannels[C]>;

/**
 * Every renderer → main message that expects no answer: preload sends through
 * `sender()`, main handles through `handleSend()`. A non-void result is a
 * `sendSync` reply.
 */
export interface SendChannels {
  'chickadee:get-settings': () => PersistedSettings;
  'chickadee:chat-history-save': (spaceId: string, roomId: string, messages: StoredChatMessage[], seenAt?: number) => void;
  'chickadee:chat-history-move': (fromSpaceId: string, toSpaceId: string) => void;
  /** Renderer console lines, already formatted, batched by lib/logForward.ts. */
  'chickadee:log': (lines: string[]) => void;
  /** An OS toast; a click reveals the window, and a named toast's click, button press or reply comes back as `chickadee:notify-action`. `reply` is the inline reply box's placeholder. */
  'chickadee:notify': (toast: { id?: string; title: string; body: string; actions?: string[]; reply?: string; silent?: boolean }) => void;
  'chickadee:notify-close': (id: string) => void;
  'chickadee:transcode-result': (id: number, result: { mp3: Uint8Array; durationMs: number } | { error: string }) => void;
  'chickadee:open-notices': () => void;

  'chickadee:window-minimize': () => void;
  'chickadee:window-maximize-toggle': () => void;
  'chickadee:window-close': () => void;
  'chickadee:window-set-compact': (
    compact: boolean,
    dock?: { width: number; min: number; max: number; panelCount: number },
  ) => void;
  'chickadee:window-set-overlay-expand': (widthPx: number) => void;
  'chickadee:window-reset-position': () => void;
  'chickadee:stage-window-control': (action: 'minimize' | 'maximize' | 'fullscreen') => void;
  /** Width over height of the stage window's video; 0 frees the window's shape. */
  'chickadee:stage-window-aspect': (ratio: number) => void;
}

export type SendChannel = keyof SendChannels;
export type SendArgs<C extends SendChannel> = Parameters<SendChannels[C]>;
