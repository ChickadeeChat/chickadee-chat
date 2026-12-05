import { exeName, type PlayingGame } from '@chickadee/shared';
import type { PlayingScan, Program } from '../../../ipc/channels';

/** Scans 15 s apart: a full-screen window seen this many times running has covered its monitor for 30 s. */
export const DETECT_SCANS = 3;

/** Full screen and never a game: browsers, video players, slideshows and ourselves. */
const NEVER_GAMES = new Set([
  'chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera.exe', 'vivaldi.exe', 'arc.exe',
  'vlc.exe', 'mpv.exe', 'mpc-hc.exe', 'mpc-hc64.exe', 'mpc-be.exe', 'mpc-be64.exe', 'potplayermini.exe',
  'potplayermini64.exe', 'wmplayer.exe', 'microsoft.media.player.exe', 'video.ui.exe', 'powerpnt.exe',
  'chickadee chat.exe', 'electron.exe',
]);

/** Whether a program auto-detection or a shared window may name; a game added by hand always counts. */
export function mayName(program: Program, notGames: readonly string[]): boolean {
  const exe = exeName(program.path);
  return !program.system && !NEVER_GAMES.has(exe) && !notGames.includes(exe);
}

export interface Detection {
  streak: { path: string; scans: number } | null;
  /** Kept while it runs, so alt-tabbing out of the game does not end it. */
  detected: Program | null;
}

export function detect(prev: Detection, scan: PlayingScan, notGames: readonly string[]): Detection {
  const front = scan.front?.covers && mayName(scan.front, notGames) ? scan.front : null;
  const streak = front && { path: front.path, scans: prev.streak?.path === front.path ? prev.streak.scans + 1 : 1 };
  if (front && streak && streak.scans >= DETECT_SCANS) {
    return { streak, detected: prev.detected?.path === front.path ? prev.detected : { path: front.path, name: front.name, system: front.system } };
  }
  const still = prev.detected && mayName(prev.detected, notGames) && isRunning(scan, prev.detected.path) ? prev.detected : null;
  return { streak, detected: still };
}

const isRunning = (scan: PlayingScan, path: string): boolean => scan.running.some((name) => name.toLowerCase() === exeName(path));

/** What the status names: the shared window, then an added game in front, then any added game running, then a detected one. */
export function pickPlaying(input: {
  shared: Program | null;
  scan: PlayingScan | null;
  games: readonly PlayingGame[];
  detected: Program | null;
}): string | null {
  const { shared, scan, games, detected } = input;
  if (shared) return shared.name;
  const front = scan?.front && games.find((g) => exeName(g.path) === exeName(scan.front!.path));
  const running = scan && games.find((g) => isRunning(scan, g.path));
  return (front || running || detected)?.name ?? null;
}
