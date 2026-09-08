import { describe, expect, it } from 'vitest';
import type { Peer, SoundboardGroup, SoundboardIconName, SoundboardLibraryClip } from '@chickadee/shared';
import {
  buildSoundboardSections,
  collectPeerGroups,
  filterSoundboardSections,
  sectionDropsIcons,
  type BuildSectionsInput,
  type SoundboardSection,
} from './soundboardSections';
import { userColor } from './userColors';

const hash = (n: string): string => n.repeat(64).slice(0, 64);

const clip = (h: string, groupId: string, name = h): SoundboardLibraryClip => ({
  hash: hash(h),
  name,
  durationMs: 1000,
  sizeBytes: 66_000,
  groupId,
  shared: true,
});

const group = (id: string, name = id): SoundboardGroup => ({ id, name });

const SELF_ACCENT = '#ff6700';
const SELF_NAME = 'You';

const peer = (
  id: string,
  displayName: string,
  clips: { hash: string; name: string; group: string; icon?: SoundboardIconName; color?: string }[],
  accentColor = '',
) =>
  ({
    id,
    // collectPeerGroups resolves an identity colour off these two, so
    // they can't be omitted from the fixture any more.
    userId: `u-${id}`,
    accentColor,
    displayName,
    soundboardClips: clips.map((c) => ({ ...c, hash: hash(c.hash), durationMs: 1000, sizeBytes: 66_000 })),
  }) as unknown as Peer;

const base = (over: Partial<BuildSectionsInput> = {}): BuildSectionsInput => ({
  presets: [{ id: 'air-horn', name: 'Air Horn' }],
  selfName: SELF_NAME,
  selfAccent: SELF_ACCENT,
  presetsEnabled: true,
  customEnabled: true,
  peerSoundsEnabled: true,
  ownClips: [],
  ownGroups: [],
  peerGroups: [],
  availableHashes: new Set<string>(),
  ...over,
});

describe('collectPeerGroups', () => {
  it('keys on the peer alone and keeps two peers separate for the same hash', () => {
    const peers = [
      peer('p1', 'Alice', [{ hash: 'a', name: 'Horn', group: 'Party' }]),
      peer('p2', 'Bob', [{ hash: 'a', name: 'Horn', group: 'Party' }]),
    ];
    expect(collectPeerGroups(peers).map((g) => g.key)).toEqual(['p1', 'p2']);
  });

  it("merges one peer's groups into a single group, in advertised order", () => {
    const peers = [
      peer('p1', 'Alice', [
        { hash: 'a', name: 'Horn', group: 'Party' },
        { hash: 'b', name: 'Boo', group: 'Spooky' },
      ]),
    ];
    const groups = collectPeerGroups(peers);
    expect(groups).toHaveLength(1);
    expect(groups[0].clips.map((c) => c.name)).toEqual(['Horn', 'Boo']);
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
        ownClips: [clip('a', 'c1')],
        ownGroups: [group('c1', 'One')],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party' }])]),
      }),
    );
    expect(sections.map((s) => s.key)).toEqual(['presets']);
  });

  it('omits peer sections but keeps own clips when peerSoundsEnabled is false', () => {
    const sections = buildSoundboardSections(
      base({
        peerSoundsEnabled: false,
        ownClips: [clip('a', 'c1')],
        ownGroups: [group('c1', 'One')],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party' }])]),
      }),
    );
    expect(sections.map((s) => s.key)).toEqual(['presets', 'own']);
  });

  it("drops a peer clip's own colour but keeps yours when peerColorsEnabled is false", () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        peerColorsEnabled: false,
        ownClips: [{ ...clip('a', 'c1'), color: '#123456' }],
        ownGroups: [group('c1', 'One')],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party', color: '#654321' }])]),
      }),
    );
    expect(sections.map((s) => s.tiles[0].color)).toEqual(['#123456', undefined]);
  });

  it('flags only peer tiles as peerOwned, so search-flattened results stay attributable', () => {
    const sections = buildSoundboardSections(
      base({
        ownClips: [clip('a', 'c1')],
        ownGroups: [group('c1', 'One')],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party' }])]),
      }),
    );
    expect(sections.map((s) => s.tiles[0].peerOwned)).toEqual([undefined, undefined, true]);
  });

  it('renders own clips as ONE flat section headed by the local display name', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownClips: [clip('a', 'c1'), clip('b', 'c2')],
        ownGroups: [group('c1', 'One'), group('c2', 'Two')],
      }),
    );
    expect(sections.map((s) => s.key)).toEqual(['own']);
    expect(sections[0].label).toBe(SELF_NAME);
    expect(sections[0].accent).toBe(SELF_ACCENT);
    expect(sections[0].tiles).toHaveLength(2);
  });

  it('collapses a peer section under their stable userId, never their session id', () => {
    const sections = buildSoundboardSections(
      base({
        ownClips: [clip('a', 'c1')],
        ownGroups: [group('c1', 'One')],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party' }])]),
      }),
    );
    expect(sections.map((s) => s.hideKey)).toEqual(['presets', 'own', 'u-p1']);
  });

  it('omits the own section entirely when there are no active clips', () => {
    expect(buildSoundboardSections(base({ presetsEnabled: false, ownClips: [] }))).toEqual([]);
  });

  it('labels a peer section with just their name, tinted with their accent', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        peerGroups: collectPeerGroups([
          peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky' }], '#3e76e8'),
        ]),
      }),
    );
    expect(sections[0].label).toBe('Alice');
    expect(sections[0].accent).toBe('#3e76e8');
  });

  it('leaves the presets section without an accent — it belongs to nobody', () => {
    expect(buildSoundboardSections(base())[0].accent).toBeUndefined();
  });

  it('marks a peer tile unavailable until its bytes are cached, but never own or preset tiles', () => {
    const sections = buildSoundboardSections(
      base({
        ownClips: [clip('a', 'c1')],
        ownGroups: [group('c1', 'One')],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party' }])]),
        availableHashes: new Set<string>(),
      }),
    );
    const byKey = Object.fromEntries(sections.map((s) => [s.key, s]));
    expect(byKey['presets'].tiles[0].available).toBe(true);
    expect(byKey['own'].tiles[0].available).toBe(true);
    expect(byKey['p1'].tiles[0].available).toBe(false);
  });

  it('marks a peer tile available once its hash is cached', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party' }])]),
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
      ownClips: [clip('a', 'c1', 'Rimshot')],
      ownGroups: [group('c1', 'Party Sounds')],
      peerGroups: collectPeerGroups([
        peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky' }]),
        peer('p2', 'Bob', [{ hash: 'b', name: 'Boo', group: 'Spooky' }]),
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

  it("matches a PEER's group name via the hidden tile field", () => {
    // The label is just the owner now, so this is the regression guard: without
    // tile.group, group search silently dies for peer clips.
    const result = filterSoundboardSections(sections, 'spooky');
    expect(result[0].tiles).toHaveLength(1); // deduped across Alice and Bob
  });

  it("matches an OWN clip's group name via the hidden tile field", () => {
    const result = filterSoundboardSections(sections, 'party sounds');
    expect(result[0].tiles.map((t) => t.name)).toEqual(['Rimshot']);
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
        ownClips: [{ ...clip('a', 'a', 'Boom'), icon: 'bomb' }],
        ownGroups: [group('a', 'Mine')],
      }),
    );
    expect(sections[0].tiles[0].icon).toBe('bomb');
  });

  it("carries a peer clip's advertised icon onto its tile", () => {
    // The whole point of putting icon on the wire: a peer's section shows the
    // glyph THEY picked, not a generic placeholder.
    const groups = collectPeerGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky', icon: 'ghost' }]),
    ]);
    expect(groups[0].clips[0].icon).toBe('ghost');

    const sections = buildSoundboardSections(base({ presetsEnabled: false, peerGroups: groups }));
    expect(sections[0].tiles[0].icon).toBe('ghost');
  });

  it('leaves icon undefined when a clip has none, without throwing', () => {
    const sections = buildSoundboardSections(
      base({
        ownClips: [clip('a', 'a', 'Plain')],
        ownGroups: [group('a', 'Mine')],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky' }])]),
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
      base({ presetsEnabled: false, ownClips: [clip('a', 'c1')], ownGroups: [group('c1', 'One')] }),
    );
    expect(sections[0].tiles[0].accent).toBe(SELF_ACCENT);
  });

  it("stamps a peer's tiles with THAT peer's explicit accent", () => {
    const groups = collectPeerGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky' }], '#3e76e8'),
    ]);
    expect(groups[0].accent).toBe('#3e76e8');
    const sections = buildSoundboardSections(base({ presetsEnabled: false, peerGroups: groups }));
    expect(sections[0].tiles[0].accent).toBe('#3e76e8');
  });

  it('falls back to the deterministic userId colour for a peer with no accent set', () => {
    const groups = collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky' }])]);
    expect(groups[0].accent).toBe(userColor('u-p1'));
  });

  it('rejects a malformed wire accent rather than passing it into a style attribute', () => {
    const groups = collectPeerGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky' }], 'red; drop table'),
    ]);
    expect(groups[0].accent).toBe(userColor('u-p1'));
  });

  it('gives two different peers different accents, so attribution is legible', () => {
    const groups = collectPeerGroups([
      peer('p1', 'Alice', [{ hash: 'a', name: 'Horn', group: 'Party' }]),
      peer('p2', 'Bob', [{ hash: 'a', name: 'Horn', group: 'Party' }]),
    ]);
    expect(groups[0].accent).not.toBe(groups[1].accent);
  });

  it('preserves the accent into the flat Search Results section', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownClips: [clip('a', 'c1', 'Rimshot')],
        ownGroups: [group('c1', 'One')],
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
        ownClips: [clipWithColor, clipWithoutColor],
        ownGroups: [group('c1', 'One')],
      }),
    );
    expect(sections[0].tiles[0].color).toBe('#8b5cf6');
    expect(sections[0].tiles[0].accent).toBe(SELF_ACCENT);
    expect(sections[0].tiles[1].color).toBeUndefined();
    expect(sections[0].tiles[1].accent).toBe(SELF_ACCENT);
  });

  it("carries a peer clip's advertised color onto its tile, keeping their accent for the ring", () => {
    // The colour is the clip owner's pick; the ring stays the owner's identity,
    // so a custom fill can never impersonate someone else's attribution.
    const groups = collectPeerGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky', color: '#8b5cf6' }], '#3e76e8'),
    ]);
    const sections = buildSoundboardSections(base({ presetsEnabled: false, peerGroups: groups }));
    expect(sections[0].tiles[0].color).toBe('#8b5cf6');
    expect(sections[0].tiles[0].accent).toBe('#3e76e8');
  });

  it('drops a malformed advertised color rather than deriving a fill nobody picked', () => {
    // resolveAccentColor would hand back a hashed colour here, painting a clip
    // its owner never coloured — and an unvalidated value would reach a style
    // attribute and feed contrastInk NaN channels.
    const groups = collectPeerGroups([
      peer('p1', 'Alice', [{ hash: 'b', name: 'Boo', group: 'Spooky', color: 'red; drop table' }]),
    ]);
    expect(groups[0].clips[0].color).toBeUndefined();
    const sections = buildSoundboardSections(base({ presetsEnabled: false, peerGroups: groups }));
    expect(sections[0].tiles[0].color).toBeUndefined();
  });

  it('carries the trigger key onto own tiles by hash, leaving unbound ones absent', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownClips: [clip('a', 'c1'), clip('b', 'c1')],
        ownGroups: [group('c1', 'One')],
        ownKeybinds: { [hash('a')]: 'F1' },
      }),
    );
    expect(sections[0].tiles[0].keybind).toBe('F1');
    expect(sections[0].tiles[1].keybind).toBeUndefined();
  });

  it('takes own tile colours from the position, suppressing the clip colour', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownClips: [{ ...clip('a', 'c1'), color: '#8b5cf6' }, clip('b', 'c1')],
        ownGroups: [group('c1', 'One')],
        ownPositionColors: ['', '#ff6700'],
      }),
    );
    // Position 1 is uncoloured, so the clip's own violet is SUPPRESSED, not used.
    expect(sections[0].tiles.map((t) => t.color)).toEqual([undefined, '#ff6700']);
  });

  it('leaves peer tiles alone — ownPositionColors is the own section only', () => {
    const sections = buildSoundboardSections(
      base({
        presetsEnabled: false,
        ownPositionColors: ['#ff6700'],
        peerGroups: collectPeerGroups([peer('p1', 'Alice', [{ hash: 'b', name: 'Horn', group: 'Party', color: '#654321' }])]),
      }),
    );
    expect(sections[0].tiles[0].color).toBe('#654321');
  });

  it('never gives a preset or a peer clip a keybind, even one advertising a bound hash', () => {
    // Positions index the LOCAL active-clip list, so a peer's identical hash
    // says nothing about which key (if any) plays it on this machine.
    const sections = buildSoundboardSections(
      base({
        peerGroups: [
          {
            key: 'p1',
            userId: 'u-p1',
            peerName: 'Alice',
            accent: '#123456',
            clips: [{ hash: hash('a'), name: 'Horn', group: 'Party' }],
          },
        ],
        ownKeybinds: { [hash('a')]: 'F1', 'air-horn': 'F2' },
        availableHashes: new Set([hash('a')]),
      }),
    );
    expect(sections.flatMap((s) => s.tiles).every((t) => t.keybind === undefined)).toBe(true);
  });
});

describe('sectionDropsIcons', () => {
  const section = (icons: (SoundboardIconName | undefined)[]): SoundboardSection => ({
    key: 'own',
    label: 'You',
    tiles: icons.map((icon, i) => ({
      ref: `custom:${i}`,
      source: 'custom' as const,
      clipId: String(i),
      name: `Clip ${i}`,
      available: true,
      icon,
    })),
  });

  it('drops the slot when the owner set no icon on any clip', () => {
    expect(sectionDropsIcons(section([undefined, undefined]), true, 'off')).toBe(true);
  });

  it('keeps it as soon as ONE clip carries an icon', () => {
    expect(sectionDropsIcons(section([undefined, 'bell']), true, 'off')).toBe(false);
  });

  it('keeps it when the label is suppressed, since nothing else identifies the clip', () => {
    expect(sectionDropsIcons(section([undefined]), false, 'off')).toBe(false);
  });

  it("keeps it when the trigger key rides that slot — it isn't the fallback glyph in there", () => {
    expect(sectionDropsIcons(section([undefined]), true, 'icon')).toBe(false);
    expect(sectionDropsIcons(section([undefined]), true, 'label')).toBe(true);
  });
});
