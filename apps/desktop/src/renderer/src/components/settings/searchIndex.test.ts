import { describe, expect, it } from 'vitest';
import { defaultSettings, type PersistedSettings } from '@chickadee/shared';
import { SETTINGS_SEARCH_COVERAGE, SETTINGS_SEARCH_INDEX, SUBSECTIONS, getSearchResults } from './searchIndex';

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

describe('search index integrity', () => {
  it('every entry with a sectionId points at a real sidebar subsection', () => {
    for (const entry of SETTINGS_SEARCH_INDEX) {
      if (!entry.sectionId) continue;
      const sections = SUBSECTIONS[entry.tab] ?? [];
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
        'Backup Signaling Servers',
        'Clear Chat History',
        'Custom Sounds',
        'Host a Signaling Server',
        'Reset Window Position',
        'Share a Category',
        'Signaling Server',
        'Sound Storage',
        'Sounds Manager',
        'Use a Different Signaling Server',
      ].sort(),
    );
  });

  it('entries carry no duplicate labels, since coverage points at them by label', () => {
    expect(LABELS.size).toBe(SETTINGS_SEARCH_INDEX.length);
  });
});
