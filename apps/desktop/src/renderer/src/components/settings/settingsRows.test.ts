import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ROWS, SECTIONS, TAB_LABELS, type SettingsRowDef } from './settingsRows';
import type { TabId } from './types';

const ALL_ROWS: [string, SettingsRowDef][] = Object.entries(ROWS);
const TAB_IDS = Object.keys(TAB_LABELS) as TabId[];

describe('declarations', () => {
  it("every row's section is one of its tab's", () => {
    const strays = ALL_ROWS.filter(([, row]) => row.section && !SECTIONS[row.tab].some((s) => s.id === row.section));
    expect(strays.map(([id, row]) => `${id} -> ${row.tab} / ${row.section}`)).toEqual([]);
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
