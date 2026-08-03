import { describe, expect, it } from 'vitest';
import type { Peer, SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import {
  buildSoundboardSections,
  collectOwnCategoryGroups,
  collectPeerCategoryGroups,
  filterSoundboardSections,
  type BuildSectionsInput,
} from './soundboardSections';

const hash = (n: string): string => n.repeat(64).slice(0, 64);

const clip = (h: string, categoryId: string, name = h): SoundboardLibraryClip => ({
  hash: hash(h),
  name,
  durationMs: 1000,
  sizeBytes: 66_000,
  categoryId,
});

const category = (id: string, name = id): SoundboardCategory => ({ id, name, shared: true });

const peer = (id: string, displayName: string, clips: { hash: string; name: string; category: string }[]) =>
  ({
    id,
    displayName,
    soundboardClips: clips.map((c) => ({ ...c, hash: hash(c.hash), durationMs: 1000, sizeBytes: 66_000 })),
  }) as unknown as Peer;

const base = (over: Partial<BuildSectionsInput> = {}): BuildSectionsInput => ({
  presets: [{ id: 'air-horn', name: 'Air Horn' }],
  presetsEnabled: true,
  customEnabled: true,
  ownGroups: [],
  peerGroups: [],
  availableHashes: new Set<string>(),
  ...over,
});

describe('collectPeerCategoryGroups', () => {
  it('groups per (peer, category) and keeps two peers separate for the same hash', () => {
    const peers = [
      peer('p1', 'Alice', [{ hash: 'a', name: 'Horn', category: 'Party' }]),
      peer('p2', 'Bob', [{ hash: 'a', name: 'Horn', category: 'Party' }]),
    ];
    const groups = collectPeerCategoryGroups(peers);
    expect(groups.map((g) => g.key)).toEqual(['p1:Party', 'p2:Party']);
  });

  it('splits one peer across their categories', () => {
    const peers = [
      peer('p1', 'Alice', [
        { hash: 'a', name: 'Horn', category: 'Party' },
        { hash: 'b', name: 'Boo', category: 'Spooky' },
      ]),
    ];
    expect(collectPeerCategoryGroups(peers).map((g) => g.category)).toEqual(['Party', 'Spooky']);
  });
});

describe('collectOwnCategoryGroups', () => {
  it('groups by category, preserving the given clip order', () => {
    const clips = [clip('a', 'c1'), clip('b', 'c1'), clip('c', 'c2')];
    const groups = collectOwnCategoryGroups(clips, [category('c1', 'One'), category('c2', 'Two')]);
    expect(groups.map((g) => g.categoryName)).toEqual(['One', 'Two']);
    expect(groups[0].clips).toHaveLength(2);
  });

  it('falls back to a generic name for a clip whose category has vanished', () => {
    expect(collectOwnCategoryGroups([clip('a', 'gone')], []).map((g) => g.categoryName)).toEqual(['Sounds']);
  });
});

describe('buildSoundboardSections', () => {
  it('omits presets when presetsEnabled is false', () => {
    expect(buildSoundboardSections(base({ presetsEnabled: false }))).toEqual([]);
  });

  it('omits own AND peer sections when customEnabled is false', () => {
    const sections = buildSoundboardSections(
      base({
        customEnabled: false,
        ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1')] }],
        peerGroups: collectPeerCategoryGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', category: 'Party' }])]),
      }),
    );
    expect(sections.map((s) => s.key)).toEqual(['presets']);
  });

  it('renders a single own category flat, with no sub-heading', () => {
    const sections = buildSoundboardSections(
      base({ presetsEnabled: false, ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1')] }] }),
    );
    expect(sections.map((s) => s.key)).toEqual(['own']);
    expect(sections[0].tiles).toHaveLength(1);
  });

  it('adds sub-headed sections when own clips span more than one category', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownGroups: [
          { categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1')] },
          { categoryId: 'c2', categoryName: 'Two', clips: [clip('b', 'c2')] },
        ],
      }),
    );
    expect(sections.map((s) => s.key)).toEqual(['own', 'own:c1', 'own:c2']);
    expect(sections[0].tiles).toHaveLength(0); // the "My Sounds" header itself
    expect(sections[1].sub).toBe(true);
  });

  it('marks a peer tile unavailable until its bytes are cached, but never own or preset tiles', () => {
    const sections = buildSoundboardSections(
      base({
        ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1')] }],
        peerGroups: collectPeerCategoryGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', category: 'Party' }])]),
        availableHashes: new Set<string>(),
      }),
    );
    const byKey = Object.fromEntries(sections.map((s) => [s.key, s]));
    expect(byKey['presets'].tiles[0].available).toBe(true);
    expect(byKey['own'].tiles[0].available).toBe(true);
    expect(byKey['p1:Party'].tiles[0].available).toBe(false);
  });

  it('marks a peer tile available once its hash is cached', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        peerGroups: collectPeerCategoryGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', category: 'Party' }])]),
        availableHashes: new Set([hash('b')]),
      }),
    );
    expect(sections[0].tiles[0].available).toBe(true);
  });
});

describe('buildSoundboardSections — recent', () => {
  const withRecent = (recentRefs: string[], over: Partial<BuildSectionsInput> = {}) =>
    buildSoundboardSections(
      base({
        ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1'), clip('b', 'c1')] }],
        recentRefs,
        ...over,
      }),
    );

  it('puts Recent first and preserves most-recent-first order', () => {
    const sections = withRecent([`custom:${hash('b')}`, 'preset:air-horn']);
    expect(sections[0].key).toBe('recent');
    expect(sections[0].tiles.map((t) => t.ref)).toEqual([`custom:${hash('b')}`, 'preset:air-horn']);
  });

  // A peer left, or the owner deactivated a category: the ref stops resolving
  // and is skipped, WITHOUT the caller having to prune its persisted list.
  it('skips refs that resolve to no tile', () => {
    const sections = withRecent([`custom:${hash('z')}`, 'preset:air-horn']);
    expect(sections[0].tiles.map((t) => t.ref)).toEqual(['preset:air-horn']);
  });

  it('omits the section entirely when nothing resolves', () => {
    const sections = withRecent([`custom:${hash('z')}`]);
    expect(sections.some((s) => s.key === 'recent')).toBe(false);
  });

  it('does not resurface a preset ref while presets are disabled', () => {
    const sections = withRecent(['preset:air-horn'], { presetsEnabled: false });
    expect(sections.some((s) => s.key === 'recent')).toBe(false);
  });

  it('respects the cap', () => {
    const sections = withRecent([`custom:${hash('a')}`, `custom:${hash('b')}`, 'preset:air-horn'], {});
    expect(sections[0].tiles).toHaveLength(3);
    const capped = buildSoundboardSections(
      base({
        ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1'), clip('b', 'c1')] }],
        recentRefs: [`custom:${hash('a')}`, `custom:${hash('b')}`, 'preset:air-horn'],
        recentCap: 2,
      }),
    );
    expect(capped[0].tiles).toHaveLength(2);
  });
});

describe('filterSoundboardSections', () => {
  const sections = buildSoundboardSections(
    base({
      presets: [{ id: 'air-horn', name: 'Air Horn' }],
      ownGroups: [{ categoryId: 'c1', categoryName: 'Party Sounds', clips: [clip('a', 'c1', 'Rimshot')] }],
      peerGroups: collectPeerCategoryGroups([
        peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', category: 'Spooky' }]),
        peer('p2', 'Bob', [{ hash: 'b', name: 'Boo', category: 'Spooky' }]),
      ]),
      availableHashes: new Set([hash('b')]),
    }),
  );

  it('returns the input identity for an empty or whitespace query', () => {
    expect(filterSoundboardSections(sections, '')).toBe(sections);
    expect(filterSoundboardSections(sections, '   ')).toBe(sections);
  });

  it('matches a tile name, case-insensitively, into one flat section', () => {
    const result = filterSoundboardSections(sections, 'RIMSH');
    expect(result).toHaveLength(1);
    expect(result[0].key).toBe('search');
    expect(result[0].tiles.map((t) => t.name)).toEqual(['Rimshot']);
  });

  it('matches a peer name via the section label', () => {
    const result = filterSoundboardSections(sections, 'alice');
    expect(result[0].tiles.map((t) => t.name)).toEqual(['Boo']);
  });

  it('matches a category name via the section label', () => {
    const result = filterSoundboardSections(sections, 'spooky');
    expect(result[0].tiles).toHaveLength(1); // deduped across Alice and Bob
  });

  it('dedupes the same hash advertised by two peers, since attribution is stripped', () => {
    const result = filterSoundboardSections(sections, 'boo');
    expect(result[0].tiles).toHaveLength(1);
  });

  it('returns [] when nothing matches', () => {
    expect(filterSoundboardSections(sections, 'zzzzz')).toEqual([]);
  });
});
