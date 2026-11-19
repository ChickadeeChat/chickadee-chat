import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import type {
  AppConfig,
  EventArgs,
  EventChannel,
  EventChannels,
  InvokeArgs,
  InvokeChannel,
  InvokeResult,
  SendArgs,
  SendChannel,
  SendChannels,
} from '../ipc/channels';
import { defaultSettings } from '@chickadee/shared';

/**
 * A bridge member typed from its InvokeChannels row, as `subscription` and
 * `sender` are from theirs, so no member restates its signature and a channel
 * name, an argument or a return value that main disagrees with fails to compile
 * rather than rejecting at runtime with "No handler registered".
 */
function invoker<C extends InvokeChannel>(channel: C): (...args: InvokeArgs<C>) => Promise<InvokeResult<C>> {
  return (...args) => ipcRenderer.invoke(channel, ...args) as Promise<InvokeResult<C>>;
}

function readConfig(): AppConfig {
  const fallback: AppConfig = {
    signalingUrl: 'ws://localhost:8080',
    // Empty, not a guessed second host: an endpoint that isn't running is
    // worse than none, since it only slows the walk to a working one.
    fallbackSignalingUrls: [],
    iceServers: [],
    // Empty, not a made-up version: a URL and ICE servers are useful defaults,
    // a version number is not: inventing one here is truthy and would mask
    // getAppVersion()'s 'unknown', displaying a wrong version as if it were real.
    appVersion: '',
    joinSecret: '',
    updateHost: '',
    voicePackHost: '',
    reportHost: '',
    communityListHost: '',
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

/** Takes the listener the channel's row declares; returns an unsubscribe fn. */
function subscription<C extends EventChannel>(channel: C): (listener: EventChannels[C]) => () => void {
  return (listener) => {
    const relay = (_e: unknown, ...args: EventArgs<C>): void => (listener as (...a: EventArgs<C>) => void)(...args);
    ipcRenderer.on(channel, relay);
    return () => ipcRenderer.removeListener(channel, relay);
  };
}

function sender<C extends SendChannel>(channel: C): (...args: SendArgs<C>) => void {
  return (...args) => ipcRenderer.send(channel, ...args);
}

/** The whole API surface exposed to the renderer over the context bridge. */
const api = {
  signalingUrl: config.signalingUrl,
  fallbackSignalingUrls: config.fallbackSignalingUrls,
  iceServers: config.iceServers,
  /** Optional shared join secret for private signaling deployments ('' = none). */
  joinSecret: config.joinSecret,
  updateHost: config.updateHost,
  voicePackHost: config.voicePackHost,
  reportHost: config.reportHost,
  communityListHost: config.communityListHost,
  communityServers: invoker('chickadee:community-servers'),
  /**
   * Over a synchronous IPC rather than argv, so the base64 avatar can't overflow
   * the command-line length limit and silently reset everything to defaults.
   */
  settings:
    (ipcRenderer.sendSync('chickadee:get-settings') as ReturnType<SendChannels['chickadee:get-settings']> | null) ??
    defaultSettings(),
  appVersion: config.appVersion,
  saveSettings: invoker('chickadee:save-settings'),
  writeClipboard: invoker('chickadee:write-clipboard'),
  edit: invoker('chickadee:edit'),
  relaunch: invoker('chickadee:relaunch'),
  openNotices: sender('chickadee:open-notices'),
  log: sender('chickadee:log'),
  notifications: {
    show: sender('chickadee:notify'),
    close: sender('chickadee:notify-close'),
    onAction: subscription('chickadee:notify-action'),
  },
  /** Soundboard and cue transcoding runs in the renderer (Chromium decodes, a wasm LAME encodes); main sends the bytes and awaits the reply. */
  onTranscodeRequest: subscription('chickadee:transcode-request'),
  sendTranscodeResult: sender('chickadee:transcode-result'),
  /** Problem reports: main builds, scrubs and uploads the bundle; nothing leaves without `send`. */
  report: {
    status: invoker('chickadee:report-status'),
    takeCrash: invoker('chickadee:report-take-crash'),
    preview: invoker('chickadee:report-preview'),
    send: invoker('chickadee:report-send'),
    discard: invoker('chickadee:report-discard'),
  },
  platform: process.platform,
  /** Sandbox-safe replacement for the deprecated File.path: resolves the real filesystem path backing an OS-dragged File (e.g. dropped from Explorer). '' for a File with no backing path. */
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  getScreenSources: invoker('chickadee:get-screen-sources'),
  /**
   * Resolves with which audio path will actually be used: 'process' (frames
   * arrive separately via onScreenAudioFrame and the renderer builds its own
   * track), 'system' (getDisplayMedia's own whole-system loopback track), or
   * 'none'.
   */
  setShareSource: invoker('chickadee:set-share-source'),
  stopScreenAudioCapture: invoker('chickadee:stop-screen-audio-capture'),
  /** Raw PCM frames (16-bit stereo 48kHz) from native per-process audio capture. */
  onScreenAudioFrame: subscription('chickadee:screen-audio-frame'),
  /** Fires if native per-process audio capture ends itself mid-share (e.g. the shared window's process crashed), never for a deliberate stopScreenAudioCapture(). */
  onScreenAudioCaptureEnded: subscription('chickadee:screen-audio-capture-ended'),
  /** Main owns the file, the caps and the LRU; the renderer hands over the whole room buffer once per window. */
  chatHistory: {
    /** Restore a room's saved log, oldest first, with when it was last on screen. Empty when nothing is stored. */
    load: invoker('chickadee:chat-history-load'),
    /** Every whisper thread saved for a Space, keyed by thread key, each as `load` returns a room. */
    loadWhispers: invoker('chickadee:chat-history-load-whispers'),
    /** Replace a room's saved log and its seen time. Fire-and-forget: the next save corrects a dropped one. */
    save: sender('chickadee:chat-history-save'),
    /** Re-key every log of a moved Space to its new id. */
    move: sender('chickadee:chat-history-move'),
    /** Erase one room's log, or every room when called with no arguments. */
    clear: invoker('chickadee:chat-history-clear'),
    stats: invoker('chickadee:chat-history-stats'),
  },
  /**
   * Content-addressed image store behind chat images. The renderer never sees a
   * filesystem path: it hands over bytes and gets a hash, then renders the image
   * through the chickadee-img:// protocol rather than reading it back.
   */
  chatImages: {
    /** Store locally-encoded bytes. Main hashes them, so the renderer can never name the file it writes. Null = unusable. */
    store: invoker('chickadee:chat-image-store'),
    /** Which of these images are already cached, index-aligned with the input. */
    hasMany: invoker('chickadee:chat-image-has-many'),
    /** Raw bytes, for serving an image to a peer. Rendering goes through the protocol instead. */
    read: invoker('chickadee:chat-image-read'),
    /** Show "Save As" and copy the cached file there. */
    saveAs: invoker('chickadee:chat-image-save-as'),
    cache: {
      /** Open a `.part` write stream for an image a P2P pull is about to receive. */
      beginWrite: invoker('chickadee:chat-image-begin-write'),
      writeChunk: invoker('chickadee:chat-image-write-chunk'),
      /** Finish the stream; re-hashes and verifies against `hash` before renaming .part into the cache. */
      endWrite: invoker('chickadee:chat-image-end-write'),
      abortWrite: invoker('chickadee:chat-image-abort-write'),
      /** Fired with a hash once its bytes are verified and in the cache, so a waiting placeholder becomes an image. */
      onAdded: subscription('chickadee:chat-image-added'),
    },
    storage: {
      stats: invoker('chickadee:chat-image-storage-stats'),
      /** Delete every cached image, including ones this device sent. Resolves with the post-clear stats. */
      clear: invoker('chickadee:chat-image-clear'),
      /** Fired after a clear so the fetch hook can forget its "already cached" set. */
      onCleared: subscription('chickadee:chat-image-cleared'),
    },
  },
  /** Via main so the renderer needs no clipboard-write permission. PNG only: nativeImage cannot decode WebP. */
  copyImage: invoker('chickadee:copy-image'),
  /**
   * Write streams, the Save dialog and all filesystem paths live in main; the
   * renderer only moves opaque transfer ids and chunk bytes. Each writeChunk
   * resolves once flushed: awaiting it IS the receive loop's backpressure.
   */
  fileTransfer: {
    /** Show "Save As" and open a .part write stream. Resolves the chosen path, or null = declined. */
    beginSave: invoker('chickadee:begin-file-save'),
    writeChunk: invoker('chickadee:write-file-chunk'),
    endSave: invoker('chickadee:end-file-save'),
    abortSave: invoker('chickadee:abort-file-save'),
    showInFolder: invoker('chickadee:show-file-in-folder'),
    /** Pick ONE folder for a whole batch; per-file streams open lazily against it. */
    beginBatchSave: invoker('chickadee:begin-batch-save'),
    /** Pick the folder auto-accepted files land in; resolves null when dismissed. */
    chooseDownloadDirectory: invoker('chickadee:choose-download-directory'),
    /** Where received files land now: the chosen folder, or Downloads while it is gone. */
    downloadDirectory: invoker('chickadee:download-directory'),
    /** Trusted sender: authorize the download folder as the batch folder, no dialog. */
    authorizeAutoBatch: invoker('chickadee:authorize-auto-batch'),
    /** Trusted sender, single file: dialog-less save into the download folder (collision-suffixed). */
    beginAutoSave: invoker('chickadee:begin-auto-save'),
    /**
     * Open one batch file's .part stream inside the authorized folder, under
     * `relDir` for a shared-folder download that keeps its folders; resolves the
     * (suffixed) name.
     */
    beginBatchFileSave: invoker('chickadee:begin-batch-file-save'),
    /** Batch settled: drop its folder authorization. */
    releaseBatch: invoker('chickadee:release-batch'),
    /** Free bytes where a batch or an opened save lands, or null when that cannot be told. */
    freeSpace: invoker('chickadee:save-free-space'),
  },
  /** The index lives in main: the renderer names catalog paths and reads through opaque handles. */
  sharedFolder: {
    choose: invoker('chickadee:shared-folder-choose'),
    /** `scan` builds the index first, for counts; without it this only checks the folder. */
    status: invoker('chickadee:shared-folder-status'),
    catalog: invoker('chickadee:shared-folder-catalog'),
    open: invoker('chickadee:shared-folder-open'),
    read: invoker('chickadee:shared-folder-read'),
    close: invoker('chickadee:shared-folder-close'),
    onChanged: subscription('chickadee:shared-folder-changed'),
  },
  /** Ingest (the renderer transcodes on main's behalf, main hashes and stores) runs from main; the renderer only moves opaque hash-keyed bytes. */
  soundboard: {
    /** Ingests each pick into `groupId` (the first group if it is omitted or gone by the time a clip lands); resolves with any per-file failures, including hitting the local clip cap. */
    addFiles: invoker('chickadee:soundboard-add-files'),
    /** Same ingest pipeline as addFiles, skipping the picker: for files dropped directly onto a group (paths resolved via getPathForFile). */
    addFilesFromPaths: invoker('chickadee:soundboard-add-files-from-paths'),
    listLibrary: invoker('chickadee:soundboard-list-library'),
    /** Any change to the library but an ingest or a trim, applied in main as one step and committed once. */
    edit: invoker('chickadee:soundboard-edit'),
    /** Cut one of this user's own clips to `range` of its untrimmed original; the full range restores it. */
    trimClip: invoker('chickadee:soundboard-trim-clip'),
    /** Copies clips as MP3s into a new folder inside one the user picks, then reveals it. */
    exportClips: invoker('chickadee:soundboard-export'),
    onLibraryChanged: subscription('chickadee:soundboard-manifest-changed'),
    cache: {
      /** Which of these content hashes are already cached locally, index-aligned with the input. Batched because every caller asks about a whole set at once. */
      hasMany: invoker('chickadee:soundboard-cache-has-many'),
      read: invoker('chickadee:soundboard-cache-read'),
      /** Open a `.part` write stream for a hash a P2P sync is about to receive. */
      beginWrite: invoker('chickadee:soundboard-cache-begin-write'),
      writeChunk: invoker('chickadee:soundboard-cache-write-chunk'),
      /** Finish the stream; re-hashes and verifies against `hash` before renaming .part into the cache. */
      endWrite: invoker('chickadee:soundboard-cache-end-write'),
      abortWrite: invoker('chickadee:soundboard-cache-abort-write'),
      /** Fired with a hash once its bytes are verified and in the cache, so a peer's press that arrived before them can replay. */
      onAdded: subscription('chickadee:soundboard-cache-added'),
    },
    /** Synced clips have no per-clip UI by design, so this is their only user-facing control beyond the startup sweep. */
    storage: {
      stats: invoker('chickadee:soundboard-storage-stats'),
      /** Delete every peer-synced clip; resolves with the post-clear stats. Clips re-sync automatically when peers next advertise them. */
      clearSynced: invoker('chickadee:soundboard-clear-synced'),
      /** Fired after a clear so the sync hook can forget its in-memory "already cached" set and re-plan. */
      onCleared: subscription('chickadee:soundboard-cache-cleared'),
    },
  },
  /** Purely local, so unlike `soundboard` there are no push events: every change here is renderer-initiated. */
  customSfx: {
    /** Open a native single-file picker, transcode the pick (trim/normalize, same pipeline as Soundboard), and store it for this slot. Null = dialog cancelled. */
    choose: invoker('chickadee:custom-sfx-choose'),
    /** Delete this slot's custom sound, reverting it to the built-in synthesized cue. */
    reset: invoker('chickadee:custom-sfx-reset'),
    listSlots: invoker('chickadee:custom-sfx-list'),
    read: invoker('chickadee:custom-sfx-read'),
  },
  /** Read-aloud: the installed Windows voices, and one line synthesized to WAV bytes. */
  tts: {
    voices: invoker('chickadee:tts-voices'),
    synthesize: invoker('chickadee:tts-synthesize'),
  },
  /**
   * Speak-for-me's engine (Kitten nano in a utility process) and its opt-in voice pack, downloaded into userData on
   * demand: one status for both, load it, turn text into chunks, render a chunk to samples.
   */
  speech: {
    status: invoker('chickadee:speech-status'),
    onStatus: subscription('chickadee:speech-status-changed'),
    load: invoker('chickadee:speech-load'),
    prepare: invoker('chickadee:speech-prepare'),
    render: invoker('chickadee:speech-render'),
    unload: invoker('chickadee:speech-unload'),
    downloadPack: invoker('chickadee:voice-pack-download'),
    removePack: invoker('chickadee:voice-pack-remove'),
  },
  /**
   * One full-replace push of every binding: actions, soundboard positions and
   * groups alike, and one edge back. Main matches accelerators and nothing
   * else: what a binding MEANS, hold mode included, is resolved in the renderer,
   * which is what lets a MIDI pad enter the same dispatch.
   */
  keybinds: {
    set: invoker('chickadee:set-keybinds'),
    onEdge: subscription('chickadee:keybind-edge'),
  },
  settingsBackup: {
    /** Save dialog + write; resolves the path, or null when dismissed. The renderer serialises; `identity` names a move file. */
    exportJson: invoker('chickadee:export-settings'),
    /** Open dialog + read; resolves the raw text, or null. Parsing and validation stay in the renderer. */
    importJson: invoker('chickadee:import-settings'),
  },
  idle: {
    /** Main polls powerMonitor against `autoAwayMinutes` (0 disables) and pushes transitions only; the renderer decides what they mean. */
    onSystemIdle: subscription('chickadee:system-idle'),
  },
  /** The in-app signaling server, which main runs while any Space is marked hosted on this PC; the renderer only reads it. */
  localSignaling: {
    status: invoker('chickadee:local-signaling-status'),
    probe: invoker('chickadee:local-signaling-probe'),
    onStatus: subscription('chickadee:local-signaling-changed'),
  },
  windowControls: {
    minimize: sender('chickadee:window-minimize'),
    toggleMaximize: sender('chickadee:window-maximize-toggle'),
    close: sender('chickadee:window-close'),
    /** `dock` is omitted when leaving compact. Its width/min/max are computed by
     *  the renderer because only it knows the individual panel widths, and in
     *  the dock only the OUTERMOST panel is elastic, so the range depends on the
     *  others' actual widths, not on a static per-count budget. */
    setCompact: sender('chickadee:window-set-compact'),
    /** Temporarily widen the docked window to host a modal, then restore. The px
     *  is what THAT overlay needs (0 to restore). Stays in compact mode; no-op
     *  when not compact. */
    setOverlayExpand: sender('chickadee:window-set-overlay-expand'),
    resetPosition: sender('chickadee:window-reset-position'),
    /** The docked window was resized by dragging its OS edge: payload is the new
     *  dock width in px, which resizes the dock's outermost panel, or the sidebar
     *  with none. Never fires while overlay-expanded or mid-transition. */
    onCompactWidthChanged: subscription('chickadee:compact-width-changed'),
  },
  /** false when minimized/hidden. Used to pause incoming video decode while invisible. */
  onWindowVisibilityChange: subscription('chickadee:window-visibility'),
  /** Tray: set its icon (data URL), current room label, and mute-from-tray. */
  setTrayIcon: invoker('chickadee:set-tray-icon'),
  setTrayRoom: invoker('chickadee:set-tray-room'),
  onTrayMute: subscription('chickadee:tray-mute'),
  onTrayDeafen: subscription('chickadee:tray-deafen'),
  setBadge: invoker('chickadee:set-badge'),
  /** Adjust the UI zoom factor */
  setZoomFactor: (factor: number): void => webFrame.setZoomFactor(factor),
  /**
   * electron-updater against the R2 update feed (NSIS-installed builds only:
   * main is a silent no-op for portable/dev, so these calls/events just never
   * fire there). Prompt-before-download: checking never pulls bytes on its
   * own, only `download()` does.
   */
  update: {
    /** Manually trigger a check (Settings/About "Check for Updates"). */
    check: invoker('chickadee:check-for-updates'),
    download: invoker('chickadee:download-update'),
    /** Quits and installs the already-downloaded update. */
    install: invoker('chickadee:install-update'),
    /** What main found before this renderer loaded (a reload, a crash recovery), or null. */
    state: invoker('chickadee:update-state'),
    /** Manual-check-only feedback: fires right after a manual check() call. */
    onChecking: subscription('chickadee:update-checking'),
    /** Fires for both silent and manual checks whenever a newer version exists. */
    onAvailable: subscription('chickadee:update-available'),
    /** Manual-check-only: no newer version found. */
    onNotAvailable: subscription('chickadee:update-not-available'),
    /** A manual check failed, or any download did. */
    onError: subscription('chickadee:update-error'),
    onDownloadProgress: subscription('chickadee:update-download-progress'),
    onDownloaded: subscription('chickadee:update-downloaded'),
  },
};

contextBridge.exposeInMainWorld('chickadee', api);

export type ChickadeeApi = typeof api;
