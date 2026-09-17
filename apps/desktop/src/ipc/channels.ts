import type {
  ChatImageMime,
  CustomSfxSlot,
  PersistedSettings,
  ScreenSource,
  SoundboardGroup,
  SoundboardIconName,
  SoundboardLibraryClip,
  SoundboardStorageStats,
  SoundboardTrimRange,
  StoredChatMessage,
} from '@chickadee/shared';

/**
 * Type-only, and imported by BOTH main and preload — which is the point. It also
 * gives the two sides a place to share a type across the process seam, instead
 * of preload keeping a hand-copied mirror of one of main's.
 */
export interface LocalSignalingStatus {
  running: boolean;
  port: number | null;
  /** Shareable ws:// URLs, best LAN candidate first. Empty when not running. */
  urls: string[];
  error: string | null;
}

export interface ChatImageStorageStats {
  bytes: number;
  count: number;
}

export interface KeybindOptions {
  enabled: boolean;
  key: string;
  mode: 'hold' | 'toggle';
}

/** A keybind that only makes sense as a toggle — there is nothing to hold. */
export interface ToggleKeybindOptions {
  enabled: boolean;
  key: string;
  mode: 'toggle';
}

export type SoundboardWriteResult = { ok: true } | { ok: false; error?: 'too-many-active-clips' };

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

export type SharedFolderChoice = { ok: true; path: string; warning?: 'broad' } | { ok: false; reason: ShareRootRefusal };

/** `unchanged`: the caller already holds this revision, so nothing needs to travel. */
export type SharedFolderCatalog = { rev: string; bytes: Uint8Array } | { rev: string; unchanged: true };

export type DownloadFolderChoice = { ok: true; path: string } | { ok: false; reason: 'overlap-share' };

/**
 * Every `ipcRenderer.invoke` channel, with its arguments and its resolved value.
 *
 * Both sides of the process seam derive from this: preload calls through
 * `invoke()` and main registers through `handleInvoke()`, so a renamed channel,
 * a changed argument or a changed return is a compile error on both sides at
 * once. Before this, each side asserted its own half and nothing compared them —
 * establishing that every channel were even reachable took three different
 * greps, because main registers them through three different idioms.
 *
 * Event channels (`ipcRenderer.on`) are deliberately NOT here: they share one
 * `subscription()` helper already and carry no arguments to mistype.
 */
export interface InvokeChannels {
  'chickadee:save-settings': (partial: Partial<PersistedSettings>) => Promise<void>;
  'chickadee:write-clipboard': (text: string) => Promise<void>;
  'chickadee:read-clipboard': () => Promise<string>;

  'chickadee:get-screen-sources': () => Promise<ScreenSource[]>;
  'chickadee:set-share-source': (
    sourceId: string,
    audio: boolean,
  ) => Promise<'process' | 'system' | 'none'>;
  'chickadee:stop-screen-audio-capture': () => Promise<void>;

  'chickadee:chat-history-load': (spaceId: string, roomId: string) => Promise<StoredChatMessage[]>;
  'chickadee:chat-history-clear': (spaceId?: string, roomId?: string) => Promise<void>;
  'chickadee:chat-history-stats': () => Promise<{ bytes: number; rooms: number }>;

  // Content-addressed chat image cache. `store` is the local-ingest path (main
  // hashes and names the file); the begin/write/end/abort quartet is the P2P
  // receive path, byte-for-byte the soundboard cache shape.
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
  'chickadee:set-idle-threshold': (seconds: number) => Promise<void>;
  'chickadee:export-settings': (json: string) => Promise<string | null>;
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

  'chickadee:soundboard-add-files': (groupId?: string) => Promise<{ errors: string[] }>;
  'chickadee:soundboard-add-files-from-paths': (
    paths: string[],
    groupId?: string,
  ) => Promise<{ errors: string[] }>;
  'chickadee:soundboard-list-library': () => Promise<{
    clips: SoundboardLibraryClip[];
    groups: SoundboardGroup[];
  }>;
  'chickadee:soundboard-remove-clip': (hash: string) => Promise<void>;
  'chickadee:soundboard-create-group': (
    name: string,
  ) => Promise<
    | { ok: true; group: SoundboardGroup }
    | { ok: false; error: 'invalid-name' | 'too-many-groups' }
  >;
  'chickadee:soundboard-rename-group': (id: string, name: string) => Promise<{ ok: boolean }>;
  'chickadee:soundboard-delete-group': (id: string) => Promise<void>;
  'chickadee:soundboard-set-clip-shared': (
    hash: string,
    shared: boolean,
  ) => Promise<SoundboardWriteResult>;
  /** Fills to the active cap rather than refusing; `skipped` is what didn't fit. */
  'chickadee:soundboard-set-group-shared': (
    id: string,
    shared: boolean,
  ) => Promise<{ ok: boolean; skipped: number }>;
  /** Void: `shared` travels with the clip, so a move can't breach the active cap. */
  'chickadee:soundboard-move-clip': (
    hash: string,
    groupId: string,
    beforeHash: string | null,
  ) => Promise<void>;
  'chickadee:soundboard-reorder-group': (id: string, beforeId: string | null) => Promise<void>;
  'chickadee:soundboard-rename-clip': (hash: string, name: string) => Promise<{ ok: boolean }>;
  'chickadee:soundboard-set-clip-icon': (
    hash: string,
    icon: SoundboardIconName | null,
  ) => Promise<{ ok: boolean }>;
  'chickadee:soundboard-set-clip-color': (
    hash: string,
    color: string | null,
  ) => Promise<{ ok: boolean }>;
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

  'chickadee:custom-sfx-choose': (
    slot: CustomSfxSlot,
  ) => Promise<{ durationMs: number } | { error: string } | null>;
  'chickadee:custom-sfx-reset': (slot: CustomSfxSlot) => Promise<void>;
  'chickadee:custom-sfx-list': () => Promise<CustomSfxSlot[]>;
  'chickadee:custom-sfx-read': (slot: CustomSfxSlot) => Promise<Uint8Array | null>;

  'chickadee:set-ptt': (opts: KeybindOptions) => Promise<void>;
  'chickadee:set-mute-keybind': (opts: KeybindOptions) => Promise<void>;
  'chickadee:set-deafen-keybind': (opts: KeybindOptions) => Promise<void>;
  'chickadee:set-camera-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-screen-share-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-chat-panel-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-soundboard-panel-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-tts-toggle-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-tts-stop-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-leave-room-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-compact-mode-keybind': (opts: ToggleKeybindOptions) => Promise<void>;
  'chickadee:set-soundboard-keybinds': (opts: {
    global: boolean;
    bindings: { position: number; key: string }[];
  }) => Promise<void>;
  'chickadee:set-soundboard-group-keybinds': (opts: {
    global: boolean;
    bindings: { id: string; key: string }[];
  }) => Promise<void>;

  'chickadee:local-signaling-start': (port?: number) => Promise<LocalSignalingStatus>;
  'chickadee:local-signaling-stop': () => Promise<LocalSignalingStatus>;
  'chickadee:local-signaling-status': () => Promise<LocalSignalingStatus>;

  'chickadee:set-tray-icon': (dataUrl: string) => Promise<void>;
  'chickadee:set-tray-room': (label: string | null) => Promise<void>;
  'chickadee:set-badge': (count: number, dataUrl: string | null) => Promise<void>;
  'chickadee:set-login-item': (open: boolean) => Promise<void>;
  'chickadee:set-always-on-top': (on: boolean) => Promise<void>;

  'chickadee:check-for-updates': () => Promise<void>;
  'chickadee:download-update': () => Promise<void>;
  'chickadee:install-update': () => Promise<void>;
}

export type InvokeChannel = keyof InvokeChannels;
export type InvokeArgs<C extends InvokeChannel> = Parameters<InvokeChannels[C]>;
export type InvokeResult<C extends InvokeChannel> = Awaited<ReturnType<InvokeChannels[C]>>;

/** The channels `registerHotkeyIpc` covers. */
export type KeybindChannel =
  | 'chickadee:set-ptt'
  | 'chickadee:set-mute-keybind'
  | 'chickadee:set-deafen-keybind'
  | 'chickadee:set-camera-keybind'
  | 'chickadee:set-screen-share-keybind'
  | 'chickadee:set-chat-panel-keybind'
  | 'chickadee:set-soundboard-panel-keybind'
  | 'chickadee:set-tts-toggle-keybind'
  | 'chickadee:set-tts-stop-keybind'
  | 'chickadee:set-leave-room-keybind'
  | 'chickadee:set-compact-mode-keybind';
