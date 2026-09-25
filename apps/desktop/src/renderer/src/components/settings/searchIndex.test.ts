import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { defaultSettings, type PersistedSettings } from '@chickadee/shared';
import { SETTINGS_SEARCH_COVERAGE, SETTINGS_SEARCH_INDEX, getSearchResults } from './searchIndex';
import { SECTIONS } from './settingsRows';

describe('getSearchResults', () => {
  it('returns nothing for empty/whitespace queries', () => {
    expect(getSearchResults('')).toEqual([]);
    expect(getSearchResults('   ')).toEqual([]);
  });

  it('matches on label, case-insensitively', () => {
    const results = getSearchResults('AVATAR');
    expect(results.some((r) => r.label === 'Avatar')).toBe(true);
  });

  it('matches on keywords (e.g. slang not in the label)', () => {
    expect(getSearchResults('pfp').some((r) => r.label === 'Avatar')).toBe(true);
    expect(getSearchResults('ptt').some((r) => r.label === 'Input Mode')).toBe(true);
  });

  it('matches on description text', () => {
    expect(getSearchResults('windows boots').some((r) => r.label === 'Launch on Startup')).toBe(true);
  });

  it('caps the result list at 6', () => {
    expect(getSearchResults('e').length).toBeLessThanOrEqual(6);
  });
});

// Asserts where a query lands, never what the result is called: labels may
// change, but a search must keep sending people to the same place.
describe('search landings', () => {
  it.each([
    ['pfp', 'profile', 'section-identity'],
    ['afk', 'profile', 'section-status'],
    ['ptt', 'audio', 'section-input-mode'],
    ['deafened', 'audio', 'section-default-states'],
    ['test speakers', 'audio', 'section-devices'],
    ['tray', 'app', 'section-app-window'],
    ['windows boots', 'app', 'section-app-window'],
    ['export', 'app', 'section-app-backup'],
    ['reset layout', 'app', 'section-app-reset'],
    ['sounds manager', 'soundboard', 'section-soundboard-catalog'],
    ['f1', 'keybindings', 'section-kb-soundboard'],
    ['mute key', 'keybindings', 'section-kb-voice'],
    ['midi', 'keybindings', 'section-kb-midi'],
    ['firewall', 'connection', 'section-connection-host'],
    ['custom emojis', 'chat', 'section-chat-emojis'],
    ['test camera', 'video', 'section-camera'],
  ])('"%s" lands on %s / %s', (query, tab, sectionId) => {
    expect(getSearchResults(query).some((r) => r.tab === tab && r.sectionId === sectionId)).toBe(true);
  });
});

describe('search index integrity', () => {
  it('every entry with a sectionId points at a real sidebar subsection', () => {
    for (const entry of SETTINGS_SEARCH_INDEX) {
      if (!entry.sectionId) continue;
      const sections: readonly { id: string }[] = SECTIONS[entry.tab];
      expect(
        sections.some((s) => s.id === entry.sectionId),
        `${entry.label} → ${entry.tab}/${entry.sectionId}`,
      ).toBe(true);
    }
  });
});

const ALL_KEYS = Object.keys(defaultSettings()) as (keyof PersistedSettings)[];
const LABELS = new Set(SETTINGS_SEARCH_INDEX.map((e) => e.label));

describe('settings search coverage', () => {
  it('records a decision for every settings key', () => {
    for (const key of ALL_KEYS) {
      expect(key in SETTINGS_SEARCH_COVERAGE, `no search decision for "${key}"`).toBe(true);
    }
    expect(Object.keys(SETTINGS_SEARCH_COVERAGE).sort()).toEqual([...ALL_KEYS].sort());
  });

  it('every claimed label exists in the index, so a rename cannot orphan a key', () => {
    for (const key of ALL_KEYS) {
      const label = SETTINGS_SEARCH_COVERAGE[key];
      if (label !== null) {
        expect(LABELS.has(label), `"${key}" points at missing entry "${label}"`).toBe(true);
      }
    }
  });

  it('every index entry is reachable from at least one key', () => {
    const claimed = new Set(Object.values(SETTINGS_SEARCH_COVERAGE).filter((l): l is string => l !== null));
    const orphans = [...LABELS].filter((l) => !claimed.has(l));
    // Entries that surface an action rather than a stored key are listed here
    // deliberately; anything else is an entry nothing can reach.
    expect(orphans.sort()).toEqual(
      [
        'Add Custom Sounds',
        'Backup Signaling Servers',
        'Clear Chat History',
        'Host a Signaling Server',
        'Image Storage',
        'Reset Layout & Sizes',
        'Share Sounds',
        'Signaling Server',
        'Sound Storage',
        'Sounds Manager',
    'Export Settings',
    'Import Settings',
    'Test Camera',
    'Test Microphone',
    'Test Speakers',
        'Use a Different Signaling Server',
      ].sort(),
    );
  });

  it('entries carry no duplicate labels, since coverage points at them by label', () => {
    expect(LABELS.size).toBe(SETTINGS_SEARCH_INDEX.length);
  });
});

/**
 * Reachability: a search result must land somewhere the setting can actually be
 * changed. The checks above prove the coverage map and the index agree with each
 * other; nothing tied either to the tabs. `chatPanelWidth` sat in both for
 * months pointing at a section whose width slider had become the divider drag.
 *
 * Parsed from source rather than rendered, following ipc/channels.test.ts: the
 * question is which keys a tab's component tree can touch at all, which is
 * static, and rendering would drag Electron and a live settings store in.
 */
describe('search entries point at a tab that can change the setting', () => {
  const SETTINGS_DIR = __dirname;
  const COMPONENTS = join(SETTINGS_DIR, '..');
  const HOOKS = join(COMPONENTS, '..', 'hooks');

  /**
   * Bound through props rather than a settings read, so the key name never
   * appears in the tab's tree. The control is real — these are ProfileTab's name
   * field, a draft SettingsModal holds, and its CustomStatusEditor, which take
   * composed props (`name`, `customStatus`, `recentStatuses`) instead of key names.
   */
  const BOUND_THROUGH_PROPS: (keyof PersistedSettings)[] = [
    'displayName',
    'customStatusEmoji',
    'customStatusText',
    'recentCustomStatuses',
  ];

  function keysTouchedBy(entryFile: string): Set<string> {
    const seen = new Set<string>();
    const keys = new Set<string>();
    const stack = [entryFile];

    while (stack.length > 0) {
      const file = stack.pop()!;
      if (seen.has(file) || !existsSync(file)) continue;
      seen.add(file);
      const src = readFileSync(file, 'utf8');

      // A hook reaches only the keys it takes a setter for: one that merely reads
      // a key, like the conflict warnings every tab imports, is no control for it.
      if (file.startsWith(HOOKS)) {
        for (const m of src.matchAll(/\[\s*\w+\s*,\s*\w+\s*\]\s*=\s*useSetting\(\s*'([^']+)'/g)) keys.add(m[1]);
      } else {
        for (const m of src.matchAll(/(?:useSetting|readSetting|writeSetting)\(\s*'([^']+)'/g)) keys.add(m[1]);
        for (const m of src.matchAll(/store\.(?:get|set)([A-Z]\w*)\(/g)) {
          keys.add(m[1][0].toLowerCase() + m[1].slice(1));
        }
      }
      // Props picked off SettingsModalProps count too, for the settings App still carries.
      const pick = src.match(/Pick<\s*SettingsModalProps,([\s\S]*?)>\s*(?:;|&)/);
      if (pick) {
        for (const m of pick[1].matchAll(/'([^']+)'/g)) {
          keys.add(m[1]);
          const onChange = m[1].match(/^onChange(\w)(\w*)$/);
          if (onChange) keys.add(onChange[1].toLowerCase() + onChange[2]);
        }
      }

      // Follow relative imports that stay inside components/, which is the tab's
      // own tree — the rows, editors and pickers it renders — or reach hooks/.
      for (const m of src.matchAll(/from\s+'(\.[^']+)'/g)) {
        const resolved = resolve(dirname(file), m[1]);
        const followed = resolved.startsWith(COMPONENTS) || resolved.startsWith(HOOKS);
        for (const ext of ['.tsx', '.ts']) {
          if (existsSync(resolved + ext) && followed) stack.push(resolved + ext);
        }
      }
    }
    return keys;
  }

  const TAB_KEYS = new Map<string, Set<string>>(
    readdirSync(SETTINGS_DIR)
      .filter((f) => f.endsWith('Tab.tsx'))
      .map((f) => [f.replace('Tab.tsx', '').toLowerCase(), keysTouchedBy(join(SETTINGS_DIR, f))]),
  );

  it('finds every tab', () => {
    expect([...TAB_KEYS.keys()].sort()).toEqual(
      ['app', 'audio', 'chat', 'connection', 'files', 'keybindings', 'notifications', 'profile', 'reactions', 'sfx', 'soundboard', 'ui', 'video'].sort(),
    );
  });

  it('every searchable key is reachable from the tab its entry names', () => {
    const byLabel = new Map(SETTINGS_SEARCH_INDEX.map((e) => [e.label, e]));
    const unreachable: string[] = [];

    for (const [key, label] of Object.entries(SETTINGS_SEARCH_COVERAGE)) {
      if (label == null) continue;
      if (BOUND_THROUGH_PROPS.includes(key as keyof PersistedSettings)) continue;
      const entry = byLabel.get(label);
      if (!entry) continue; // the orphan-label test above owns this case
      if (!TAB_KEYS.get(entry.tab)?.has(key)) unreachable.push(`${key} -> '${label}' (${entry.tab} tab)`);
    }

    expect(unreachable).toEqual([]);
  });

  it('every key pinned as prop-bound really is absent from its tab', () => {
    // Guards the escape hatch: once such a control reads its own key, the pin
    // should go, or it silently exempts a key that no longer needs exempting.
    for (const key of BOUND_THROUGH_PROPS) {
      const label = SETTINGS_SEARCH_COVERAGE[key];
      expect(label, `${key} should still be searchable`).toBeTruthy();
      const entry = SETTINGS_SEARCH_INDEX.find((e) => e.label === label)!;
      expect(TAB_KEYS.get(entry.tab)?.has(key), `${key} is reachable now — drop the pin`).toBe(false);
    }
  });
});
