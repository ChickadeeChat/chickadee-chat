import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { defaultSettings, type PersistedSettings } from '@chickadee/shared';
import { ROWS, SECTIONS, TAB_LABELS, UNSEARCHABLE_SETTINGS, getSearchResults, type SettingsRowDef } from './settingsRows';
import type { TabId } from './types';

const ALL_ROWS: [string, SettingsRowDef][] = Object.entries(ROWS);
const TAB_IDS = Object.keys(TAB_LABELS) as TabId[];

describe('getSearchResults', () => {
  it('returns nothing for empty/whitespace queries', () => {
    expect(getSearchResults('')).toEqual([]);
    expect(getSearchResults('   ')).toEqual([]);
  });

  it('matches on label, case-insensitively', () => {
    expect(getSearchResults('AVATAR').some((r) => r.id === 'avatarDataUrl')).toBe(true);
  });

  it('matches on keywords (e.g. slang not in the label)', () => {
    expect(getSearchResults('pfp').some((r) => r.id === 'avatarDataUrl')).toBe(true);
    expect(getSearchResults('ptt').some((r) => r.id === 'inputMode')).toBe(true);
  });

  it('matches on the hint the row shows', () => {
    expect(getSearchResults('windows boots').some((r) => r.id === 'launchOnStartup')).toBe(true);
  });

  it('finds a section that stands for a composite control', () => {
    expect(getSearchResults('sounds manager')[0]).toMatchObject({ id: 'section-soundboard-catalog', label: 'Sound catalog' });
  });

  it('ranks rows whose label names the query above keyword and hint matches', () => {
    // Voice threshold and Automatic gain control mention volume only in their
    // hints, and are declared before most of these.
    expect(getSearchResults('volume').slice(0, 6).map((r) => r.id)).toEqual(
      ['micVolume', 'outputVolume', 'sfxVolume', 'soundboardVolume', 'ttsVolume', 'peerVolumes'],
    );
  });

  it('caps the result list at 6', () => {
    expect(getSearchResults('e').length).toBeLessThanOrEqual(6);
  });

  it('finds a built-in shortcut by its key text and the picker by its old name', () => {
    const finds = (query: string, id: string): boolean => getSearchResults(query).some((r) => r.id === id);
    expect(finds('ctrl+f', 'shortcutChatSearch')).toBe(true);
    expect(finds('ctrl+,', 'shortcutSettings')).toBe(true);
    expect(finds('f11', 'shortcutFillScreen')).toBe(true);
    expect(finds('mention', 'shortcutMention')).toBe(true);
  });
});

// Asserts where a query lands, never what the result is called: labels may
// change, but a search must keep sending people to the same place.
describe('search landings', () => {
  it.each([
    ['pfp', 'profile', 'section-profile'],
    ['afk', 'profile', 'section-profile'],
    ['ptt', 'audio', 'section-input-mode'],
    ['deafened', 'audio', 'section-default-states'],
    ['test speakers', 'audio', 'section-devices'],
    ['tray', 'app', 'section-app-window'],
    ['windows boots', 'app', 'section-app-window'],
    ['export', 'app', 'section-app-backup'],
    ['reset layout', 'app', 'section-app-reset'],
    ['sounds manager', 'soundboard', 'section-soundboard-catalog'],
    ['f1', 'soundboard', 'section-soundboard-positions'],
    ['mute key', 'keybindings', 'section-kb-voice'],
    ['midi', 'keybindings', 'section-kb-midi'],
    ['firewall', 'connection', 'section-connection-host'],
    ['dedicated', 'connection', 'section-connection-host'],
    ['custom emojis', 'chat', 'section-chat-emojis'],
    ['test camera', 'video', 'section-camera'],
  ])('"%s" lands on %s / %s', (query, tab, sectionId) => {
    expect(getSearchResults(query).some((r) => r.tab === tab && r.sectionId === sectionId)).toBe(true);
  });
});

describe('declarations', () => {
  it("every row's section is one of its tab's", () => {
    const strays = ALL_ROWS.filter(([, row]) => row.section && !SECTIONS[row.tab].some((s) => s.id === row.section));
    expect(strays.map(([id, row]) => `${id} -> ${row.tab} / ${row.section}`)).toEqual([]);
  });
});

// A row changes the setting its id names plus any in its keys; a section, those
// in its keys. What no declaration changes has to be declared unsearchable.
describe('settings search coverage', () => {
  const ALL_KEYS = Object.keys(defaultSettings()) as (keyof PersistedSettings)[];
  const sectionLists: readonly (readonly { id: string; keys?: readonly string[] }[])[] = Object.values(SECTIONS);
  const claimed = new Set<string>([
    ...ALL_ROWS.flatMap(([id, row]) => [id, ...(row.keys ?? [])]),
    ...sectionLists.flat().flatMap((s) => s.keys ?? []),
  ]);

  it('every setting is changed by a declared row or section, or listed as unsearchable', () => {
    expect(ALL_KEYS.filter((key) => !claimed.has(key) && !UNSEARCHABLE_SETTINGS.includes(key))).toEqual([]);
  });

  it('no setting listed as unsearchable is changed by a declaration', () => {
    expect(UNSEARCHABLE_SETTINGS.filter((key) => claimed.has(key))).toEqual([]);
  });
});

/**
 * A declaration no tab draws is a search result that lands on nothing: the
 * chatPanelWidth entry outlived its slider for months that way. Read from source
 * rather than rendered, as ipc/channels.test.ts does, because whether a tab can
 * draw a row is static and rendering would need every tab's state set up.
 */
describe('the tabs draw what is declared', () => {
  const SETTINGS_DIR = __dirname;
  const COMPONENTS = join(SETTINGS_DIR, '..');

  /** A tab's file plus every component it imports from components/, transitively. */
  function sourcesOf(entry: string): string[] {
    const seen = new Set<string>();
    const stack = [entry];
    while (stack.length > 0) {
      const file = stack.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const m of readFileSync(file, 'utf8').matchAll(/from\s+'(\.[^']+)'/g)) {
        const target = resolve(dirname(file), m[1]) + '.tsx';
        if (target.startsWith(COMPONENTS) && existsSync(target)) stack.push(target);
      }
    }
    return [...seen].map((file) => readFileSync(file, 'utf8'));
  }

  const SOURCES = new Map(
    readdirSync(SETTINGS_DIR)
      .filter((f) => f.endsWith('Tab.tsx'))
      .map((f) => [f.replace('Tab.tsx', '').toLowerCase(), sourcesOf(join(SETTINGS_DIR, f))]),
  );
  const found = (tab: TabId, pattern: RegExp): Set<string> =>
    new Set((SOURCES.get(tab) ?? []).flatMap((src) => [...src.matchAll(pattern)].map((m) => m[1])));
  const HEADING = /id="(section-[a-z-]+)"/g;

  it('finds a *Tab.tsx for every tab and a tab for every *Tab.tsx', () => {
    expect([...SOURCES.keys()].sort()).toEqual([...TAB_IDS].sort());
  });

  it('every declared row is drawn by the tab it names', () => {
    const undrawn = ALL_ROWS.filter(([id, row]) => !found(row.tab, /\bROWS\.(\w+)/g).has(id));
    expect(undrawn.map(([id, row]) => `${id} (${row.tab})`)).toEqual([]);
  });

  it('every section is drawn by its tab', () => {
    const undrawn = TAB_IDS.flatMap((tab) => SECTIONS[tab].filter((s) => !found(tab, HEADING).has(s.id)).map((s) => `${s.id} (${tab})`));
    expect(undrawn).toEqual([]);
  });

  it('every file draws its headings in the order the sidebar lists them', () => {
    for (const tab of TAB_IDS) {
      const order: string[] = SECTIONS[tab].map((s) => s.id);
      for (const src of SOURCES.get(tab) ?? []) {
        const drawn = [...src.matchAll(HEADING)].map((m) => m[1]).filter((id) => order.includes(id));
        expect(drawn, tab).toEqual(order.filter((id) => drawn.includes(id)));
      }
    }
  });
});
