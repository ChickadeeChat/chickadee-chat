import { describe, expect, it } from 'vitest';
import type { Peer, SoundboardCategory, SoundboardIconName, SoundboardLibraryClip } from '@chickadee/shared';
import {
  buildSoundboardSections,
  collectOwnCategoryGroups,
  collectPeerCategoryGroups,
  filterSoundboardSections,
  type BuildSectionsInput,
} from './soundboardSections';
import { userColor } from './userColors';

const hash = (n: string): string => n.repeat(64).slice(0, 64);

const clip = (h: string, categoryId: string, name = h): SoundboardLibraryClip => ({
  hash: hash(h),
  name,
  durationMs: 1000,
  sizeBytes: 66_000,
  categoryId,
});

const category = (id: string, name = id): SoundboardCategory => ({ id, name, shared: true });

const SELF_ACCENT = '#ff6700';

const peer = (
  id: string,
  displayName: string,
  clips: { hash: string; name: string; category: string; icon?: SoundboardIconName }[],
  accentColor = '',
) =>
  ({
    id,
    // collectPeerCategoryGroups resolves an identity colour off these two, so
    // they can't be omitted from the fixture any more.
    userId: `u-${id}`,
    accentColor,
    displayName,
    soundboardClips: clips.map((c) => ({ ...c, hash: hash(c.hash), durationMs: 1000, sizeBytes: 66_000 })),
  }) as unknown as Peer;

const base = (over: Partial<BuildSectionsInput> = {}): BuildSectionsInput => ({
  presets: [{ id: 'air-horn', name: 'Air Horn' }],
  selfAccent: SELF_ACCENT,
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

describe('tile icons', () => {
  it('carries a preset icon onto its tile', () => {
    const sections = buildSoundboardSections(
      base({ presets: [{ id: 'air-horn', name: 'Air Horn', icon: 'megaphone' }] }),
    );
    expect(sections[0].tiles[0].icon).toBe('megaphone');
  });

  it('carries an own clip icon onto its tile', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownGroups: [
          {
            categoryId: 'a',
            categoryName: 'Mine',
            clips: [{ ...clip('a', 'a', 'Boom'), icon: 'bomb' }],
          },
        ],
      }),
    );
    expect(sections[0].tiles[0].icon).toBe('bomb');
  });

  it("carries a peer clip's advertised icon onto its tile", () => {
    // The whole point of putting icon on the wire: a peer's section shows the
    // glyph THEY picked, not a generic placeholder.
    const groups = collectPeerCategoryGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', category: 'Spooky', icon: 'ghost' }]),
    ]);
    expect(groups[0].clips[0].icon).toBe('ghost');

    const sections = buildSoundboardSections(base({ presetsEnabled: false, peerGroups: groups }));
    expect(sections[0].tiles[0].icon).toBe('ghost');
  });

  it('leaves icon undefined when a clip has none, without throwing', () => {
    const sections = buildSoundboardSections(
      base({
        ownGroups: [{ categoryId: 'a', categoryName: 'Mine', clips: [clip('a', 'a', 'Plain')] }],
        peerGroups: collectPeerCategoryGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', category: 'Spooky' }])]),
      }),
    );
    for (const section of sections) {
      for (const tile of section.tiles) expect(tile.icon).toBeUndefined();
    }
  });

  it('preserves icons through the flat Search Results section', () => {
    const sections = buildSoundboardSections(
      base({ presets: [{ id: 'air-horn', name: 'Air Horn', icon: 'megaphone' }] }),
    );
    expect(filterSoundboardSections(sections, 'horn')[0].tiles[0].icon).toBe('megaphone');
  });
});

describe('tile accent (whose sound is this)', () => {
  it('leaves presets without an accent so they fall back to blaze', () => {
    // Presets belong to nobody — attributing them to the local user would be a lie.
    const sections = buildSoundboardSections(base());
    expect(sections[0].key).toBe('presets');
    expect(sections[0].tiles[0].accent).toBeUndefined();
  });

  it('stamps own tiles with the local identity colour', () => {
    const sections = buildSoundboardSections(
      base({ presetsEnabled: false, ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1')] }] }),
    );
    expect(sections[0].tiles[0].accent).toBe(SELF_ACCENT);
  });

  it("stamps a peer's tiles with THAT peer's explicit accent", () => {
    const groups = collectPeerCategoryGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', category: 'Spooky' }], '#3e76e8'),
    ]);
    expect(groups[0].accent).toBe('#3e76e8');
    const sections = buildSoundboardSections(base({ presetsEnabled: false, peerGroups: groups }));
    expect(sections[0].tiles[0].accent).toBe('#3e76e8');
  });

  it('falls back to the deterministic userId colour for a peer with no accent set', () => {
    const groups = collectPeerCategoryGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', category: 'Spooky' }])]);
    expect(groups[0].accent).toBe(userColor('u-p1'));
  });

  it('rejects a malformed wire accent rather than passing it into a style attribute', () => {
    const groups = collectPeerCategoryGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', category: 'Spooky' }], 'red; drop table'),
    ]);
    expect(groups[0].accent).toBe(userColor('u-p1'));
  });

  it('gives two different peers different accents, so attribution is legible', () => {
    const groups = collectPeerCategoryGroups([
      peer('p1', 'Alice', [{ hash: 'a', name: 'Horn', category: 'Party' }]),
      peer('p2', 'Bob', [{ hash: 'a', name: 'Horn', category: 'Party' }]),
    ]);
    expect(groups[0].accent).not.toBe(groups[1].accent);
  });

  it('preserves the accent into the flat Search Results section', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1', 'Rimshot')] }],
      }),
    );
    expect(filterSoundboardSections(sections, 'rimshot')[0].tiles[0].accent).toBe(SELF_ACCENT);
  });

  it('assigns custom button color to tile.color on own clip while preserving user identity accent', () => {
    const clipWithColor: SoundboardLibraryClip = {
      ...clip('a', 'c1', 'Rimshot'),
      color: '#8b5cf6',
    };
    const clipWithoutColor = clip('b', 'c1', 'Applause');
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clipWithColor, clipWithoutColor] }],
      }),
    );
    expect(sections[0].tiles[0].color).toBe('#8b5cf6');
    expect(sections[0].tiles[0].accent).toBe(SELF_ACCENT);
    expect(sections[0].tiles[1].color).toBeUndefined();
    expect(sections[0].tiles[1].accent).toBe(SELF_ACCENT);
  });

  it('carries the trigger key onto own tiles by hash, leaving unbound ones absent', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownGroups: [{ categoryId: 'c1', categoryName: 'One', clips: [clip('a', 'c1'), clip('b', 'c1')] }],
        ownKeybinds: { [hash('a')]: 'F1' },
      }),
    );
    expect(sections[0].tiles[0].keybind).toBe('F1');
    expect(sections[0].tiles[1].keybind).toBeUndefined();
  });

  it('never gives a preset or a peer clip a keybind, even one advertising a bound hash', () => {
    // Positions index the LOCAL active-clip list, so a peer's identical hash
    // says nothing about which key (if any) plays it on this machine.
    const sections = buildSoundboardSections(
      base({
        peerGroups: [
          {
            key: 'p1:Party',
            peerName: 'Alice',
            accent: '#123456',
            category: 'Party',
            clips: [{ hash: hash('a'), name: 'Horn' }],
          },
        ],
        ownKeybinds: { [hash('a')]: 'F1', 'air-horn': 'F2' },
        availableHashes: new Set([hash('a')]),
      }),
    );
    expect(sections.flatMap((s) => s.tiles).every((t) => t.keybind === undefined)).toBe(true);
  });
});
