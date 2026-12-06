import { describe, expect, it } from 'vitest';
import type { PlayingScan, Program } from '../../../ipc/channels';
import { DETECT_SCANS, detect, mayName, pickPlaying, type Detection } from './playingLogic';

const HADES: Program = { path: 'C:/Games/Hades/Hades.exe', name: 'Hades', system: false };
const CELESTE: Program = { path: 'D:/Celeste/Celeste.exe', name: 'Celeste', system: false };
const NONE: Detection = { streak: null, detected: null };

const scanOf = (front: Program | null, covers = true, running = front ? [front.path.split('/').pop()!] : []): PlayingScan => ({
  running,
  front: front && { ...front, covers },
});

function scans(n: number, scan: PlayingScan, from = NONE, notGames: string[] = []): Detection {
  let d = from;
  for (let i = 0; i < n; i++) d = detect(d, scan, notGames);
  return d;
}

describe('mayName', () => {
  it('refuses Windows components, the built-in non-games and the user list', () => {
    expect(mayName(HADES, [])).toBe(true);
    expect(mayName({ ...HADES, system: true }, [])).toBe(false);
    expect(mayName({ path: 'C:/Program Files/Google/Chrome/chrome.exe', name: 'Google Chrome', system: false }, [])).toBe(false);
    expect(mayName(HADES, ['hades.exe'])).toBe(false);
  });
});

describe('detect', () => {
  it('names a program once it has covered its monitor for DETECT_SCANS scans', () => {
    expect(scans(DETECT_SCANS - 1, scanOf(HADES)).detected).toBeNull();
    expect(scans(DETECT_SCANS, scanOf(HADES)).detected).toEqual(HADES);
  });

  it('starts over when another window comes to the front, or one stops covering it', () => {
    const half = scans(DETECT_SCANS - 1, scanOf(HADES));
    expect(scans(1, scanOf(CELESTE), half).detected).toBeNull();
    expect(scans(1, scanOf(HADES, false), half).streak).toBeNull();
  });

  it('keeps the detected game while it runs, and drops it once it exits', () => {
    const found = scans(DETECT_SCANS, scanOf(HADES));
    const tabbedOut = detect(found, scanOf(CELESTE, false, ['Hades.exe', 'Celeste.exe']), []);
    expect(tabbedOut.detected).toBe(found.detected);
    expect(detect(tabbedOut, scanOf(null), []).detected).toBeNull();
  });

  it('never names a program marked not a game, and lets one go once marked', () => {
    expect(scans(DETECT_SCANS, scanOf(HADES), NONE, ['hades.exe']).detected).toBeNull();
    const found = scans(DETECT_SCANS, scanOf(HADES));
    expect(detect(found, scanOf(HADES), ['hades.exe']).detected).toBeNull();
  });
});

describe('pickPlaying', () => {
  const games = [
    { path: 'E:/Other/hades.exe', name: 'Hades (mine)' },
    { path: 'D:/Celeste/Celeste.exe', name: 'Celeste' },
  ];

  it('names the shared window first', () => {
    expect(pickPlaying({ shared: CELESTE, scan: scanOf(HADES), games, detected: HADES })).toBe('Celeste');
  });

  it('names an added game in front over one merely running, by its own name, matched on the exe', () => {
    const scan = scanOf(HADES, false, ['Celeste.exe', 'Hades.exe']);
    expect(pickPlaying({ shared: null, scan, games, detected: null })).toBe('Hades (mine)');
    expect(pickPlaying({ shared: null, scan: scanOf(null, true, ['Celeste.exe']), games, detected: null })).toBe('Celeste');
  });

  it('falls back to the detected game, then to nothing', () => {
    expect(pickPlaying({ shared: null, scan: scanOf(null), games, detected: HADES })).toBe('Hades');
    expect(pickPlaying({ shared: null, scan: null, games: [], detected: null })).toBeNull();
  });
});
