import { clampGameName, type Playing } from '@chickadee/shared';
import type { PlayingScan, Program } from '../../../ipc/channels';
import { useSlice } from '../hooks/useSlice';
import { readLocalCapture, subscribeLocalCapture } from './localCapture';
import { detect, mayName, pickPlaying, type Detection } from './playingLogic';
import { readPresence, subscribePresence } from './presence';
import { onSettingChange, readSetting } from './settings';

/**
 * Playing status: what we tell the Space we play, and what automatic detection found for Settings to offer.
 * It scans only while on, connected, and with a source to scan for, so with it off the native module never loads.
 */
export interface PlayingState {
  playing: Playing | null;
  detected: Program | null;
}

const SCAN_MS = 15_000;

let state: PlayingState = { playing: null, detected: null };
const listeners = new Set<() => void>();
let scan: PlayingScan | null = null;
let detection: Detection = { streak: null, detected: null };
let timer: ReturnType<typeof setInterval> | undefined;
/** The window we share, and its program once asked: undefined until then. */
let shared: { sourceId: string; program?: Program | null } | null = null;
let shareSource: string | null = null;
let connected = false;

export const readPlaying = (): PlayingState => state;

export function subscribePlaying(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePlaying<T>(select: (state: PlayingState) => T): T {
  return useSlice(subscribePlaying, readPlaying, select);
}

function set(next: PlayingState): void {
  if (next.playing?.name === state.playing?.name && next.playing?.leads === state.playing?.leads && next.detected === state.detected) return;
  state = next;
  for (const listener of listeners) listener();
}

function sources(): { games: boolean; share: boolean; auto: boolean } {
  const on = readSetting('playingStatus') && connected;
  return {
    games: on && readSetting('playingAddedGames') && readSetting('playingGames').length > 0,
    share: on && readSetting('playingSharedWindow'),
    auto: on && readSetting('playingAutoDetect'),
  };
}

/** The line from what we know; a new game leads the custom status, one still running keeps its place. */
function apply(): void {
  const { games, share, auto } = sources();
  const notGames = readSetting('notGames');
  if (!auto || (detection.detected && !mayName(detection.detected, notGames))) detection = { streak: null, detected: null };
  const program = share && shared?.program && mayName(shared.program, notGames) ? shared.program : null;
  const name = clampGameName(
    pickPlaying({ shared: program, scan, games: games ? readSetting('playingGames') : [], detected: detection.detected }) ?? '',
  );
  const playing = name ? { name, leads: state.playing?.name === name ? state.playing.leads : true } : null;
  set({ playing, detected: detection.detected });
}

async function tick(): Promise<void> {
  const next = await window.chickadee?.playing.scan().catch(() => null);
  if (!timer) return;
  scan = next ?? null;
  if (scan && sources().auto) detection = detect(detection, scan, readSetting('notGames'));
  apply();
}

function schedule(): void {
  const { games, share, auto } = sources();
  if ((games || auto) && !timer) {
    timer = setInterval(() => void tick(), SCAN_MS);
    void tick();
  } else if (!games && !auto && timer) {
    clearInterval(timer);
    timer = undefined;
    scan = null;
  }
  if (share && shared && shared.program === undefined) {
    const asked = shared;
    asked.program = null;
    void window.chickadee?.playing
      .windowProgram(asked.sourceId)
      .then((program) => {
        asked.program = program;
        if (shared === asked) apply();
      })
      .catch(() => {});
  }
  apply();
}

for (const key of ['playingStatus', 'playingAddedGames', 'playingSharedWindow', 'playingAutoDetect', 'playingGames', 'notGames'] as const) {
  onSettingChange(key, schedule);
}

// The custom status just set is newer than the game.
for (const key of ['customStatusEmoji', 'customStatusText'] as const) {
  onSettingChange(key, () => {
    if (state.playing?.leads) set({ ...state, playing: { ...state.playing, leads: false } });
  });
}

// Presence writes on every speaking edge, so this compares one flag before doing anything.
subscribePresence(() => {
  const now = readPresence().status === 'connected';
  if (now === connected) return;
  connected = now;
  schedule();
});

subscribeLocalCapture(() => {
  const sourceId = readLocalCapture().screenSource;
  if (sourceId === shareSource) return;
  shareSource = sourceId;
  shared = sourceId?.startsWith('window:') ? { sourceId } : null;
  schedule();
});
