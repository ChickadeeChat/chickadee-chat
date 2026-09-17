import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import type {
  ChatImageStorageStats,
  DownloadFolderChoice,
  InvokeArgs,
  InvokeChannel,
  InvokeResult,
  LocalSignalingStatus,
  SharedFolderCatalog,
  SharedFolderChoice,
  SharedFolderStatus,
} from '../ipc/channels';
import {
  DEFAULT_ICE_SERVERS,
  defaultSettings,
  type ChatImageMime,
  type CustomSfxSlot,
  type PersistedSettings,
  type ScreenSource,
  type SoundboardGroup,
  type SoundboardIconName,
  type SoundboardLibraryClip,
  type SoundboardStorageStats,
  type SoundboardTrimRange,
  type StoredChatMessage,
} from '@chickadee/shared';

interface AppConfig {
  signalingUrl: string;
  fallbackSignalingUrls: string[];
  iceServers: RTCIceServer[];
  appVersion: string;
  joinSecret: string;
}

/**
 * The one way preload reaches main. Typed from InvokeChannels, so a channel
 * name, an argument or a return value that main disagrees with fails to compile
 * rather than rejecting at runtime with "No handler registered".
 */
function invoke<C extends InvokeChannel>(
  channel: C,
  ...args: InvokeArgs<C>
): Promise<InvokeResult<C>> {
  return ipcRenderer.invoke(channel, ...args) as Promise<InvokeResult<C>>;
}

function readConfig(): AppConfig {
  const fallback: AppConfig = {
    signalingUrl: 'ws://localhost:8080',
    // Empty, not a guessed second host: an endpoint that isn't running is
    // worse than none, since it only slows the walk to a working one.
    fallbackSignalingUrls: [],
    iceServers: DEFAULT_ICE_SERVERS,
    // Empty, not a made-up version: a URL and ICE servers are useful defaults,
    // a version number is not — inventing one here is truthy and would mask
    // getAppVersion()'s 'unknown', displaying a wrong version as if it were real.
    appVersion: '',
    joinSecret: '',
  };
  const arg = process.argv.find((a) => a.startsWith('--chickadee-config='));
  if (!arg) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(arg.slice('--chickadee-config='.length)) as AppConfig) };
  } catch {
    return fallback;
  }
}

const config = readConfig();

/** Returns an unsubscribe fn. All the hotkey/tray events share this shape. */
function subscription(channel: string): (cb: () => void) => () => void {
  return (cb) => {
    const listener = (): void => cb();
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

function payloadSubscription<T>(channel: string): (cb: (payload: T) => void) => () => void {
  return (cb) => {
    const listener = (_e: unknown, payload: T): void => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

/** The whole API surface exposed to the renderer over the context bridge. */
const api = {
  signalingUrl: config.signalingUrl,
  fallbackSignalingUrls: config.fallbackSignalingUrls,
  iceServers: config.iceServers,
  /** Optional shared join secret for private signaling deployments ('' = none). */
  joinSecret: config.joinSecret,
  /**
   * Over a synchronous IPC rather than argv, so the base64 avatar can't overflow
   * the command-line length limit and silently reset everything to defaults.
   */
  settings:
    (ipcRenderer.sendSync('chickadee:get-settings') as PersistedSettings | null) ??
    defaultSettings(),
  appVersion: config.appVersion,
  saveSettings: (partial: Partial<PersistedSettings>): Promise<void> =>
    invoke('chickadee:save-settings', partial),
  writeClipboard: (text: string): Promise<void> =>
    invoke('chickadee:write-clipboard', text),
  readClipboard: (): Promise<string> =>
    invoke('chickadee:read-clipboard'),
  platform: process.platform,
  /** Sandbox-safe replacement for the deprecated File.path — resolves the real filesystem path backing an OS-dragged File (e.g. dropped from Explorer). '' for a File with no backing path. */
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  getScreenSources: (): Promise<ScreenSource[]> =>
    invoke('chickadee:get-screen-sources'),
  /**
   * Resolves with which audio path will actually be used: 'process' (frames
   * arrive separately via onScreenAudioFrame and the renderer builds its own
   * track), 'system' (getDisplayMedia's own whole-system loopback track), or
   * 'none'.
   */
  setShareSource: (sourceId: string, audio: boolean): Promise<'process' | 'system' | 'none'> =>
    invoke('chickadee:set-share-source', sourceId, audio),
  stopScreenAudioCapture: (): Promise<void> => invoke('chickadee:stop-screen-audio-capture'),
  /** Raw PCM frames (16-bit stereo 48kHz) from native per-process audio capture. */
  onScreenAudioFrame: payloadSubscription<Uint8Array>('chickadee:screen-audio-frame'),
  /** Fires if native per-process audio capture ends itself mid-share (e.g. the shared window's process crashed) — never for a deliberate stopScreenAudioCapture(). */
  onScreenAudioCaptureEnded: subscription('chickadee:screen-audio-capture-ended'),
  /** Main owns the file, the caps and the LRU; the renderer hands over the whole room buffer on a debounce. */
  chatHistory: {
    /** Restore a room's saved log, oldest first. Empty when nothing is stored. */
    load: (spaceId: string, roomId: string): Promise<StoredChatMessage[]> =>
      invoke('chickadee:chat-history-load', spaceId, roomId),
    /** Replace a room's saved log. Fire-and-forget: the next save corrects a dropped one. */
    save: (spaceId: string, roomId: string, messages: StoredChatMessage[]): void =>
      ipcRenderer.send('chickadee:chat-history-save', spaceId, roomId, messages),
    /** Erase one room's log, or every room when called with no arguments. */
    clear: (spaceId?: string, roomId?: string): Promise<void> =>
      invoke('chickadee:chat-history-clear', spaceId, roomId),
    stats: (): Promise<{ bytes: number; rooms: number }> =>
      invoke('chickadee:chat-history-stats'),
  },
  /**
   * Content-addressed image store behind chat images. The renderer never sees a
   * filesystem path: it hands over bytes and gets a hash, then renders the image
   * through the chickadee-img:// protocol rather than reading it back.
   */
  chatImages: {
    /** Store locally-encoded bytes. Main hashes them, so the renderer can never name the file it writes. Null = unusable. */
    store: (bytes: Uint8Array, mime: ChatImageMime): Promise<string | null> =>
      invoke('chickadee:chat-image-store', bytes, mime),
    /** Which of these images are already cached, index-aligned with the input. */
    hasMany: (items: { hash: string; mime: ChatImageMime }[]): Promise<boolean[]> =>
      invoke('chickadee:chat-image-has-many', items),
    /** Raw bytes, for serving an image to a peer. Rendering goes through the protocol instead. */
    read: (hash: string, mime: ChatImageMime): Promise<Uint8Array | null> =>
      invoke('chickadee:chat-image-read', hash, mime),
    /** Show "Save As" and copy the cached file there. */
    saveAs: (hash: string, mime: ChatImageMime): Promise<void> =>
      invoke('chickadee:chat-image-save-as', hash, mime),
    cache: {
      /** Open a `.part` write stream for an image a P2P pull is about to receive. */
      beginWrite: (hash: string, mime: ChatImageMime): Promise<boolean> =>
        invoke('chickadee:chat-image-begin-write', hash, mime),
      writeChunk: (hash: string, chunk: Uint8Array): Promise<void> =>
        invoke('chickadee:chat-image-write-chunk', hash, chunk),
      /** Finish the stream; re-hashes and verifies against `hash` before renaming .part into the cache. */
      endWrite: (hash: string): Promise<void> => invoke('chickadee:chat-image-end-write', hash),
      abortWrite: (hash: string): Promise<void> => invoke('chickadee:chat-image-abort-write', hash),
      /** Fired with a hash once its bytes are verified and in the cache, so a waiting placeholder becomes an image. */
      onAdded: payloadSubscription<string>('chickadee:chat-image-added'),
    },
    storage: {
      stats: (): Promise<ChatImageStorageStats> => invoke('chickadee:chat-image-storage-stats'),
      /** Delete every cached image, including ones this device sent. Resolves with the post-clear stats. */
      clear: (): Promise<ChatImageStorageStats> => invoke('chickadee:chat-image-clear'),
      /** Fired after a clear so the fetch hook can forget its "already cached" set. */
      onCleared: subscription('chickadee:chat-image-cleared'),
    },
  },
  /** Via main so the renderer needs no clipboard-write permission. PNG only — nativeImage cannot decode WebP. */
  copyImage: (dataUrl: string): Promise<void> => invoke('chickadee:copy-image', dataUrl),
  /**
   * Write streams, the Save dialog and all filesystem paths live in main; the
   * renderer only moves opaque transfer ids and chunk bytes. Each writeChunk
   * resolves once flushed — awaiting it IS the receive loop's backpressure.
   */
  fileTransfer: {
    /** Show "Save As" and open a .part write stream. Resolves the chosen path, or null = declined. */
    beginSave: (transferId: string, suggestedName: string): Promise<string | null> =>
      invoke('chickadee:begin-file-save', transferId, suggestedName),
    writeChunk: (transferId: string, chunk: Uint8Array): Promise<void> =>
      invoke('chickadee:write-file-chunk', transferId, chunk),
    endSave: (transferId: string): Promise<string> =>
      invoke('chickadee:end-file-save', transferId),
    abortSave: (transferId: string): Promise<void> =>
      invoke('chickadee:abort-file-save', transferId),
    showInFolder: (transferId: string): Promise<void> =>
      invoke('chickadee:show-file-in-folder', transferId),
    /** Pick ONE folder for a whole batch; per-file streams open lazily against it. */
    beginBatchSave: (batchId: string): Promise<string | null> =>
      invoke('chickadee:begin-batch-save', batchId),
    /** Pick the folder auto-accepted files land in; resolves null when dismissed. */
    chooseDownloadDirectory: (): Promise<DownloadFolderChoice | null> =>
      invoke('chickadee:choose-download-directory'),
    /** Trusted sender: authorize the download folder as the batch folder, no dialog. */
    authorizeAutoBatch: (batchId: string): Promise<string | null> =>
      invoke('chickadee:authorize-auto-batch', batchId),
    /** Trusted sender, single file: dialog-less save into the download folder (collision-suffixed). */
    beginAutoSave: (transferId: string, suggestedName: string): Promise<string | null> =>
      invoke('chickadee:begin-auto-save', transferId, suggestedName),
    /**
     * Open one batch file's .part stream inside the authorized folder, under
     * `relDir` for a shared-folder download that keeps its folders; resolves the
     * (suffixed) name.
     */
    beginBatchFileSave: (
      batchId: string,
      fileTransferId: string,
      suggestedName: string,
      relDir?: string,
    ): Promise<string | null> =>
      invoke('chickadee:begin-batch-file-save', batchId, fileTransferId, suggestedName, relDir),
    /** Batch settled: drop its folder authorization. */
    releaseBatch: (batchId: string): Promise<void> =>
      invoke('chickadee:release-batch', batchId),
    /** Free bytes where a batch or an opened save lands, or null when that cannot be told. */
    freeSpace: (id: string): Promise<number | null> => invoke('chickadee:save-free-space', id),
  },
  /** The index lives in main: the renderer names catalog paths and reads through opaque handles. */
  sharedFolder: {
    choose: (): Promise<SharedFolderChoice | null> => invoke('chickadee:shared-folder-choose'),
    /** `scan` builds the index first, for counts; without it this only checks the folder. */
    status: (scan: boolean): Promise<SharedFolderStatus> => invoke('chickadee:shared-folder-status', scan),
    catalog: (ifRev?: string): Promise<SharedFolderCatalog | null> =>
      invoke('chickadee:shared-folder-catalog', ifRev),
    open: (path: string, size: number): Promise<string | null> =>
      invoke('chickadee:shared-folder-open', path, size),
    read: (handle: string, offset: number, length: number): Promise<Uint8Array> =>
      invoke('chickadee:shared-folder-read', handle, offset, length),
    close: (handle: string): Promise<void> => invoke('chickadee:shared-folder-close', handle),
    onChanged: subscription('chickadee:shared-folder-changed'),
  },
  /** Ingest (ffmpeg transcode + hashing) runs entirely in main; the renderer only moves opaque hash-keyed bytes. */
  soundboard: {
    /** Ingests each pick into `groupId` (Ungrouped if omitted or stale); resolves with any per-file failures, including hitting the local or active-clip cap. */
    addFiles: (groupId?: string): Promise<{ errors: string[] }> => invoke('chickadee:soundboard-add-files', groupId),
    /** Same ingest pipeline as addFiles, skipping the picker — for files dropped directly onto a group (paths resolved via getPathForFile). */
    addFilesFromPaths: (paths: string[], groupId?: string): Promise<{ errors: string[] }> =>
      invoke('chickadee:soundboard-add-files-from-paths', paths, groupId),
    listLibrary: (): Promise<{ clips: SoundboardLibraryClip[]; groups: SoundboardGroup[] }> =>
      invoke('chickadee:soundboard-list-library'),
    removeClip: (hash: string): Promise<void> => invoke('chickadee:soundboard-remove-clip', hash),
    /** Create a new, initially-empty group. */
    createGroup: (
      name: string,
    ): Promise<{ ok: true; group: SoundboardGroup } | { ok: false; error: 'invalid-name' | 'too-many-groups' }> =>
      invoke('chickadee:soundboard-create-group', name),
    renameGroup: (id: string, name: string): Promise<{ ok: boolean }> =>
      invoke('chickadee:soundboard-rename-group', id, name),
    /** Delete a group — its clips cascade to the first surviving one. Deleting the LAST group has nowhere to cascade to, so its clips go with it and the library is left with none. */
    deleteGroup: (id: string): Promise<void> => invoke('chickadee:soundboard-delete-group', id),
    /** Advertise or retract ONE clip; rejected if it would exceed the active-clip cap. */
    setClipShared: (
      hash: string,
      shared: boolean,
    ): Promise<{ ok: true } | { ok: false; error?: 'too-many-active-clips' }> =>
      invoke('chickadee:soundboard-set-clip-shared', hash, shared),
    /** The bulk arm of setClipShared, over every clip in a group (including Ungrouped) in one write. Activating fills to the cap and reports how many clips didn't fit. */
    setGroupShared: (id: string, shared: boolean): Promise<{ ok: boolean; skipped: number }> =>
      invoke('chickadee:soundboard-set-group-shared', id, shared),
    /**
     * Move a clip to a group and/or reposition it — drag position IS clip
     * order. `beforeHash: null` appends to the end (of the destination
     * group); a given hash inserts immediately before that clip. Cannot
     * fail: `shared` travels with the clip, so the active total is unchanged.
     */
    moveClip: (hash: string, groupId: string, beforeHash: string | null): Promise<void> =>
      invoke('chickadee:soundboard-move-clip', hash, groupId, beforeHash),
    /** Reposition a group. `beforeId: null` moves it to the end. Group order decides which hotkey positions its clips occupy. */
    reorderGroup: (id: string, beforeId: string | null): Promise<void> =>
      invoke('chickadee:soundboard-reorder-group', id, beforeId),
    renameClip: (hash: string, name: string): Promise<{ ok: boolean }> =>
      invoke('chickadee:soundboard-rename-clip', hash, name),
    /** Set one of this user's own clips' tile icon; `null` clears it. */
    setClipIcon: (hash: string, icon: SoundboardIconName | null): Promise<{ ok: boolean }> =>
      invoke('chickadee:soundboard-set-clip-icon', hash, icon),
    /** Set one of this user's own clips' custom tile accent color; `null` or `''` clears it. */
    setClipColor: (hash: string, color: string | null): Promise<{ ok: boolean }> =>
      invoke('chickadee:soundboard-set-clip-color', hash, color),
    /** Cut one of this user's own clips to `range` of its untrimmed original; the full range restores it. */
    trimClip: (
      hash: string,
      range: SoundboardTrimRange,
    ): Promise<{ ok: true } | { ok: false; error: 'invalid' | 'duplicate' | 'failed' }> =>
      invoke('chickadee:soundboard-trim-clip', hash, range),
    onLibraryChanged: payloadSubscription<{ clips: SoundboardLibraryClip[]; groups: SoundboardGroup[] }>(
      'chickadee:soundboard-manifest-changed',
    ),
    cache: {
      /** Which of these content hashes are already cached locally, index-aligned with the input. Batched because every caller asks about a whole set at once. */
      hasMany: (hashes: string[]): Promise<boolean[]> =>
        invoke('chickadee:soundboard-cache-has-many', hashes),
      read: (hash: string): Promise<Uint8Array | null> => invoke('chickadee:soundboard-cache-read', hash),
      /** Open a `.part` write stream for a hash a P2P sync is about to receive. */
      beginWrite: (hash: string): Promise<boolean> => invoke('chickadee:soundboard-cache-begin-write', hash),
      writeChunk: (hash: string, chunk: Uint8Array): Promise<void> =>
        invoke('chickadee:soundboard-cache-write-chunk', hash, chunk),
      /** Finish the stream; re-hashes and verifies against `hash` before renaming .part into the cache. */
      endWrite: (hash: string): Promise<void> => invoke('chickadee:soundboard-cache-end-write', hash),
      abortWrite: (hash: string): Promise<void> => invoke('chickadee:soundboard-cache-abort-write', hash),
      /** Fired with a hash once its bytes are verified and in the cache, so an open panel can un-dim that tile without re-probing. */
      onAdded: payloadSubscription<string>('chickadee:soundboard-cache-added'),
    },
    /** Synced clips have no per-clip UI by design, so this is their only user-facing control beyond the startup sweep. */
    storage: {
      stats: (): Promise<SoundboardStorageStats> => invoke('chickadee:soundboard-storage-stats'),
      /** Delete every peer-synced clip; resolves with the post-clear stats. Clips re-sync automatically when peers next advertise them. */
      clearSynced: (): Promise<SoundboardStorageStats> => invoke('chickadee:soundboard-clear-synced'),
      /** Fired after a clear so the sync hook can forget its in-memory "already cached" set and re-plan. */
      onCleared: subscription('chickadee:soundboard-cache-cleared'),
    },
  },
  /** Purely local, so unlike `soundboard` there are no push events — every change here is renderer-initiated. */
  customSfx: {
    /** Open a native single-file picker, ffmpeg-process the pick (trim/normalize, same pipeline as Soundboard), and store it for this slot. Null = dialog cancelled. */
    choose: (slot: CustomSfxSlot): Promise<{ durationMs: number } | { error: string } | null> =>
      invoke('chickadee:custom-sfx-choose', slot),
    /** Delete this slot's custom sound, reverting it to the built-in synthesized cue. */
    reset: (slot: CustomSfxSlot): Promise<void> => invoke('chickadee:custom-sfx-reset', slot),
    listSlots: (): Promise<CustomSfxSlot[]> => invoke('chickadee:custom-sfx-list'),
    read: (slot: CustomSfxSlot): Promise<Uint8Array | null> => invoke('chickadee:custom-sfx-read', slot),
  },
  /** One full-replace push of every bound slot. Positions map to clips at trigger time in the renderer, so main never needs the library. */
  soundboardKeybinds: {
    set: (opts: { global: boolean; bindings: { position: number; key: string }[] }): Promise<void> =>
      invoke('chickadee:set-soundboard-keybinds', opts),
    onSlot: payloadSubscription<string>('chickadee:soundboard-slot'),
    setGroups: (opts: { global: boolean; bindings: { id: string; key: string }[] }): Promise<void> =>
      invoke('chickadee:set-soundboard-group-keybinds', opts),
    onGroup: payloadSubscription<string>('chickadee:soundboard-group'),
  },
  /**
   * Host a signaling server from this machine, as a backup for when the hosted
   * one is down. Returns the bound port + shareable LAN URLs so the host can
   * pass one to the people they're calling.
   */
  settingsBackup: {
    /** Save dialog + write; resolves the path, or null when dismissed. The renderer serialises. */
    exportJson: (json: string): Promise<string | null> => invoke('chickadee:export-settings', json),
    /** Open dialog + read; resolves the raw text, or null. Parsing and validation stay in the renderer. */
    importJson: (): Promise<string | null> => invoke('chickadee:import-settings'),
  },
  idle: {
    /** 0 disables. Main polls powerMonitor and pushes transitions only; the renderer decides what they mean. */
    setThreshold: (seconds: number): Promise<void> => invoke('chickadee:set-idle-threshold', seconds),
    onSystemIdle: payloadSubscription<boolean>('chickadee:system-idle'),
  },
  localSignaling: {
    start: (port?: number): Promise<LocalSignalingStatus> =>
      invoke('chickadee:local-signaling-start', port),
    stop: (): Promise<LocalSignalingStatus> => invoke('chickadee:local-signaling-stop'),
    status: (): Promise<LocalSignalingStatus> => invoke('chickadee:local-signaling-status'),
  },
  windowControls: {
    minimize: (): void => ipcRenderer.send('chickadee:window-minimize'),
    toggleMaximize: (): void => ipcRenderer.send('chickadee:window-maximize-toggle'),
    close: (): void => ipcRenderer.send('chickadee:window-close'),
    /** `dock` is omitted when leaving compact. Its width/min/max are computed by
     *  the renderer because only it knows the individual panel widths — and in
     *  the dock only the OUTERMOST panel is elastic, so the range depends on the
     *  others' actual widths, not on a static per-count budget. */
    setCompact: (
      compact: boolean,
      dock?: { width: number; min: number; max: number; panelCount: number },
    ): void => ipcRenderer.send('chickadee:window-set-compact', compact, dock),
    setWindowWidth: (px: number): void => ipcRenderer.send('chickadee:window-set-width', px),
    /** Temporarily widen the docked window to host a modal, then restore. The px
     *  is what THAT overlay needs (0 to restore). Stays in compact mode; no-op
     *  when not compact. */
    setOverlayExpand: (px: number): void =>
      ipcRenderer.send('chickadee:window-set-overlay-expand', px),
    resetPosition: (): void => ipcRenderer.send('chickadee:window-reset-position'),
    /** The docked window was resized by dragging its OS edge — payload is the new
     *  dock width in px, so the renderer can persist it exactly like an in-app
     *  sidebar drag. Never fires in compact+chat or while overlay-expanded. */
    onCompactWidthChanged: payloadSubscription<number>('chickadee:compact-width-changed'),
  },
  /** false when minimized/hidden. Used to pause incoming video decode while invisible. */
  onWindowVisibilityChange: (cb: (visible: boolean) => void): (() => void) => {
    const listener = (_e: unknown, visible: boolean): void => cb(visible);
    ipcRenderer.on('chickadee:window-visibility', listener);
    return () => ipcRenderer.removeListener('chickadee:window-visibility', listener);
  },
  setPushToTalk: (opts: { enabled: boolean; key: string; mode: 'hold' | 'toggle' }): Promise<void> =>
    invoke('chickadee:set-ptt', opts),
  onPushToTalk: subscription('chickadee:ptt-toggle'),
  onPttStart: subscription('chickadee:ptt-start'),
  onPttStop: subscription('chickadee:ptt-stop'),
  setMuteKeybind: (opts: { enabled: boolean; key: string; mode: 'hold' | 'toggle' }): Promise<void> =>
    invoke('chickadee:set-mute-keybind', opts),
  onMuteToggle: subscription('chickadee:mute-toggle'),
  onMuteStart: subscription('chickadee:mute-start'),
  onMuteStop: subscription('chickadee:mute-stop'),
  setDeafenKeybind: (opts: { enabled: boolean; key: string; mode: 'hold' | 'toggle' }): Promise<void> =>
    invoke('chickadee:set-deafen-keybind', opts),
  onDeafenToggle: subscription('chickadee:deafen-toggle'),
  onDeafenStart: subscription('chickadee:deafen-start'),
  onDeafenStop: subscription('chickadee:deafen-stop'),
  setCameraKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-camera-keybind', opts),
  onCameraToggle: subscription('chickadee:camera-toggle'),
  /** Register/unregister the screen share toggle hotkey in main. */
  setScreenShareKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-screen-share-keybind', opts),
  onScreenShareToggle: subscription('chickadee:screen-share-toggle'),
  /** Register/unregister the chat panel toggle hotkey in main. */
  setChatPanelKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-chat-panel-keybind', opts),
  onChatPanelToggle: subscription('chickadee:chat-panel-toggle'),
  /** Register/unregister the soundboard panel toggle hotkey in main. */
  setSoundboardPanelKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-soundboard-panel-keybind', opts),
  onSoundboardPanelToggle: subscription('chickadee:soundboard-panel-toggle'),
  /** Register/unregister the TTS toggle hotkey in main. */
  setTtsToggleKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-tts-toggle-keybind', opts),
  onTtsToggle: subscription('chickadee:tts-toggle'),
  /** Register/unregister the TTS stop hotkey in main. */
  setTtsStopKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-tts-stop-keybind', opts),
  onTtsStop: subscription('chickadee:tts-stop'),
  setLeaveRoomKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-leave-room-keybind', opts),
  onLeaveRoomToggle: subscription('chickadee:leave-room-toggle'),
  setCompactModeKeybind: (opts: { enabled: boolean; key: string; mode: 'toggle' }): Promise<void> =>
    invoke('chickadee:set-compact-mode-keybind', opts),
  onCompactModeToggle: subscription('chickadee:compact-mode-toggle'),
  /** Tray: set its icon (data URL), current room label, and mute-from-tray. */
  setTrayIcon: (dataUrl: string): Promise<void> => invoke('chickadee:set-tray-icon', dataUrl),
  setTrayRoom: (label: string | null): Promise<void> =>
    invoke('chickadee:set-tray-room', label),
  onTrayMute: subscription('chickadee:tray-mute'),
  onTrayDeafen: subscription('chickadee:tray-deafen'),
  setBadge: (count: number, dataUrl: string | null): Promise<void> =>
    invoke('chickadee:set-badge', count, dataUrl),
  /** Adjust the UI zoom factor */
  setZoomFactor: (factor: number): void => webFrame.setZoomFactor(factor),
  /** Toggle launch-on-system-startup (packaged builds). */
  setLoginItem: (open: boolean): Promise<void> =>
    invoke('chickadee:set-login-item', open),
  /** Pin/unpin the window above all other apps. */
  setAlwaysOnTop: (on: boolean): Promise<void> =>
    invoke('chickadee:set-always-on-top', on),
  /**
   * electron-updater against GitHub releases (NSIS-installed builds only —
   * main is a silent no-op for portable/dev, so these calls/events just never
   * fire there). Prompt-before-download: checking never pulls bytes on its
   * own, only `download()` does.
   */
  update: {
    /** Manually trigger a check (Settings/About "Check for Updates"). */
    check: (): Promise<void> => invoke('chickadee:check-for-updates'),
    download: (): Promise<void> => invoke('chickadee:download-update'),
    /** Quits and installs the already-downloaded update. */
    install: (): Promise<void> => invoke('chickadee:install-update'),
    /** Manual-check-only feedback: fires right after a manual check() call. */
    onChecking: subscription('chickadee:update-checking'),
    /** Fires for both silent and manual checks whenever a newer version exists. */
    onAvailable: payloadSubscription<{ version: string; releaseNotes: string | null }>(
      'chickadee:update-available',
    ),
    /** Manual-check-only: no newer version found. */
    onNotAvailable: subscription('chickadee:update-not-available'),
    /** Manual-check-only: the check or download failed. */
    onError: payloadSubscription<string>('chickadee:update-error'),
    onDownloadProgress: payloadSubscription<{ percent: number }>('chickadee:update-download-progress'),
    onDownloaded: payloadSubscription<{ version: string }>('chickadee:update-downloaded'),
  },
};

contextBridge.exposeInMainWorld('chickadee', api);

export type ChickadeeApi = typeof api;
