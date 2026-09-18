import {
  DEFAULT_ROOMS,
  defaultSettings,
  type EndpointPreference,
  type PersistedSettings,
  type Room,
  type SpaceInfo,
} from '@chickadee/shared';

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

type SettingsKey = keyof PersistedSettings;

const listeners = new Map<SettingsKey, Set<() => void>>();
const effects = new Map<SettingsKey, Set<(value: never) => void>>();

function persist(partial: Partial<PersistedSettings>): void {
  const prev = cache;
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
  // After the cache update so a listener reads the new value, and keyed by
  // what actually changed so an unrelated write can't re-render a subscriber.
  // Every write path funnels through here, including the older `store.setX`
  // accessors, so a `useSetting` subscriber sees writes from either surface.
  const keys = Object.keys(partial) as SettingsKey[];
  for (const key of keys) {
    const forKey = listeners.get(key);
    if (forKey) for (const notify of forKey) notify();
  }
  // After every listener, so an effect that throws can't leave a subscriber stale.
  for (const key of keys) {
    const value = readSetting(key);
    if (Object.is(prev[key] ?? DEFAULTS[key], value)) continue;
    const forKey = effects.get(key);
    if (forKey) for (const run of forKey) run(value as never);
  }
}

function register<T>(map: Map<SettingsKey, Set<T>>, key: SettingsKey, entry: T): () => void {
  let forKey = map.get(key);
  if (!forKey) {
    forKey = new Set();
    map.set(key, forKey);
  }
  forKey.add(entry);
  return () => {
    forKey.delete(entry);
    if (forKey.size === 0) map.delete(key);
  };
}

/**
 * The keyed settings interface. `read` returns the same reference between
 * writes, which is what lets `useSyncExternalStore` use it as a snapshot
 * directly — `DEFAULTS` is module-level, so even the missing-key path is stable.
 */
export function readSetting<K extends SettingsKey>(key: K): PersistedSettings[K] {
  return (cache[key] ?? DEFAULTS[key]) as PersistedSettings[K];
}

export function writeSetting<K extends SettingsKey>(key: K, value: PersistedSettings[K]): void {
  persist({ [key]: value } as Partial<PersistedSettings>);
}

/** Several keys in one save, as Reset and Import write; each changed key's effects run once. */
export function writeSettings(patch: Partial<PersistedSettings>): void {
  persist(patch);
}

export function subscribeSetting(key: SettingsKey, notify: () => void): () => void {
  return register(listeners, key, notify);
}

/**
 * Runs `effect` after every write that CHANGES `key`, whoever made it: a tab, the
 * control bar, Reset or Import. What a write must also do is registered here,
 * never beside the one control that happens to write it.
 */
export function onSettingChange<K extends SettingsKey>(
  key: K,
  effect: (value: PersistedSettings[K]) => void,
): () => void {
  return register<(value: never) => void>(effects, key, effect);
}

/** Schema defaults, used as read fallbacks for settings files written before a key existed. */
export const DEFAULTS = defaultSettings();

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
  getPeerVolumes: getter('peerVolumes'),
  setPeerVolume: (userId: string, volume: number): void =>
    persist({ peerVolumes: { ...(cache.peerVolumes ?? {}), [userId]: volume } }),
  getPeerScreenVolumes: getter('peerScreenVolumes'),
  setPeerScreenVolume: (userId: string, volume: number): void =>
    persist({ peerScreenVolumes: { ...(cache.peerScreenVolumes ?? {}), [userId]: volume } }),
  getAutoAcceptEnabled: getter('autoAcceptEnabled'),
  getAutoAcceptUsers: getter('autoAcceptUsers'),
  addAutoAcceptUser: (userId: string, displayName: string): void => {
    const current = cache.autoAcceptUsers ?? [];
    if (current.some((u) => u.userId === userId)) return;
    persist({ autoAcceptUsers: [...current, { userId, displayName }] });
  },
  removeAutoAcceptUser: (userId: string): void =>
    persist({ autoAcceptUsers: (cache.autoAcceptUsers ?? []).filter((u) => u.userId !== userId) }),
  setChatPanelWidth: setter('chatPanelWidth'),
  setSidebarWidthScale: setter('sidebarWidthScale'),
  getChatTtsEnabled: getter('chatTtsEnabled'),
  getChatTtsSpeakName: getter('chatTtsSpeakName'),
  getChatTtsSpeakOwnMessages: getter('chatTtsSpeakOwnMessages'),
  getChatTtsSpeakWhenFocused: getter('chatTtsSpeakWhenFocused'),
  getVoicePreference: getter('voicePreference'),
  getReactionsEnabled: getter('reactionsEnabled'),
  setSoundboardPanelWidth: setter('soundboardPanelWidth'),
};

// Off means off: turning any of these off erases what it kept, whoever turned it
// off, so turning it back on starts clean. Main owns writing the geometry; this is
// the one place the renderer touches it.
onSettingChange('rememberWindowBounds', (on) => {
  if (!on) writeSettings({ windowBounds: null, windowMaximized: false, windowLayouts: {} });
});
onSettingChange('chatHistoryPersist', (on) => {
  if (!on) void window.chickadee?.chatHistory?.clear();
});
onSettingChange('rememberRecentStatuses', (on) => {
  if (!on) writeSetting('recentCustomStatuses', []);
});
