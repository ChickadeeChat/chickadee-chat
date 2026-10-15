import { describe, expect, it } from 'vitest';
import type { SoundboardIconName } from '@chickadee/shared';
import type { SoundboardSection, SoundboardTile } from './soundboardSections';
import { peerSlotShown, sectionGrid, tileFace, type TileDisplay } from './soundboardTileFace';

const display = (over: Partial<TileDisplay> = {}): TileDisplay => ({
  icons: true,
  labels: true,
  keybindDisplay: 'off',
  peerIcons: true,
  peerLabels: true,
  ...over,
});

const tile = (i: number, over: Partial<SoundboardTile> = {}): SoundboardTile => ({
  ref: `custom:${i}`,
  source: 'custom',
  clipId: String(i),
  name: `Clip ${i}`,
  ...over,
});

const section = (
  kind: 'preset' | 'own' | 'peer' | 'search',
  icons: (SoundboardIconName | undefined)[],
  peerOwned = kind === 'peer',
): SoundboardSection => ({
  key: kind,
  label: kind,
  hideKey: kind === 'search' ? undefined : kind,
  tiles: icons.map((icon, i) => tile(i, { icon, peerOwned: peerOwned || undefined })),
});

describe('sectionGrid', () => {
  it('is pads without labels and labels without icons, whatever the section', () => {
    expect(sectionGrid(section('own', ['bell']), display({ labels: false }))).toBe('pads');
    expect(sectionGrid(section('own', ['bell']), display({ icons: false }))).toBe('labels');
    expect(sectionGrid(section('own', ['bell']), display())).toBe('full');
  });

  it('drops the icons of an own or preset section when the owner set no icon on any clip', () => {
    for (const kind of ['own', 'preset'] as const) {
      expect(sectionGrid(section(kind, [undefined, undefined]), display())).toBe('labels');
      expect(sectionGrid(section(kind, [undefined, 'bell']), display())).toBe('full');
    }
  });

  it('keeps the icons of an iconless own section when its key rides that slot', () => {
    expect(sectionGrid(section('own', [undefined]), display({ keybindDisplay: 'icon' }))).toBe('full');
    expect(sectionGrid(section('own', [undefined]), display({ keybindDisplay: 'label' }))).toBe('labels');
  });

  it('always drops a peer section\'s icons when peer icons are hidden', () => {
    const peer = section('peer', ['bell']);
    expect(sectionGrid(peer, display({ peerIcons: false }))).toBe('labels');
    expect(sectionGrid(peer, display({ peerIcons: false, peerLabels: false }))).toBe('labels');
    expect(sectionGrid(peer, display({ peerIcons: false, keybindDisplay: 'icon' }))).toBe('labels');
  });

  it('keeps the icons of an iconless peer section when its labels are hidden', () => {
    const peer = section('peer', [undefined]);
    expect(sectionGrid(peer, display())).toBe('labels');
    expect(sectionGrid(peer, display({ peerLabels: false }))).toBe('full');
  });

  it('never drops the icons of Search Results, so its height does not move while typing', () => {
    const allPeer = (icons: (SoundboardIconName | undefined)[]) => section('search', icons, true);
    expect(sectionGrid(allPeer(['bell']), display({ peerIcons: false }))).toBe('full');
    expect(sectionGrid(allPeer([undefined, undefined]), display())).toBe('full');
    expect(sectionGrid(section('search', [undefined], false), display())).toBe('full');
  });
});

describe('tileFace', () => {
  it('holds glyph and name on the full grid', () => {
    expect(tileFace(tile(0), 'full', display())).toEqual({ icon: 'glyph', label: 'name' });
  });

  it('holds only the name on the labels grid and only the glyph on pads', () => {
    expect(tileFace(tile(0), 'labels', display())).toEqual({ icon: null, label: 'name' });
    expect(tileFace(tile(0), 'pads', display({ labels: false }))).toEqual({ icon: 'glyph', label: null });
  });

  it('is empty on pads with icons off too', () => {
    expect(tileFace(tile(0), 'pads', display({ icons: false, labels: false }))).toEqual({ icon: null, label: null });
  });

  it('puts the key into the slot keybindDisplay names, only when the tile has one', () => {
    const keyed = tile(0, { keybind: 'F1' });
    expect(tileFace(keyed, 'full', display({ keybindDisplay: 'icon' }))).toEqual({ icon: 'key', label: 'name' });
    expect(tileFace(keyed, 'full', display({ keybindDisplay: 'label' }))).toEqual({ icon: 'glyph', label: 'key' });
    expect(tileFace(keyed, 'pads', display({ labels: false, keybindDisplay: 'icon' }))).toEqual({ icon: 'key', label: null });
    expect(tileFace(tile(0), 'full', display({ keybindDisplay: 'icon' }))).toEqual({ icon: 'glyph', label: 'name' });
    expect(tileFace(keyed, 'full', display({ keybindDisplay: 'off' }))).toEqual({ icon: 'glyph', label: 'name' });
  });

  it('shows no key in a closed slot', () => {
    const keyed = tile(0, { keybind: 'F1' });
    expect(tileFace(keyed, 'labels', display({ keybindDisplay: 'icon' }))).toEqual({ icon: null, label: 'name' });
    expect(tileFace(keyed, 'pads', display({ labels: false, keybindDisplay: 'label' }))).toEqual({ icon: 'glyph', label: null });
  });

  it('closes a peer tile\'s hidden slots and leaves other owners\' tiles alone', () => {
    const peer = tile(0, { peerOwned: true });
    expect(tileFace(peer, 'full', display({ peerIcons: false }))).toEqual({ icon: null, label: 'name' });
    expect(tileFace(peer, 'full', display({ peerLabels: false }))).toEqual({ icon: 'glyph', label: null });
    expect(tileFace(peer, 'full', display({ peerIcons: false, peerLabels: false }))).toEqual({ icon: null, label: null });
    expect(tileFace(tile(0), 'full', display({ peerIcons: false, peerLabels: false }))).toEqual({ icon: 'glyph', label: 'name' });
    expect(tileFace(peer, 'pads', display({ labels: false, peerIcons: false }))).toEqual({ icon: null, label: null });
  });
});

describe('peerSlotShown', () => {
  it('only a peer tile can have a slot hidden', () => {
    expect(peerSlotShown(tile(0, { peerOwned: true }), false)).toBe(false);
    expect(peerSlotShown(tile(0), false)).toBe(true);
    expect(peerSlotShown(tile(0, { peerOwned: true }), true)).toBe(true);
  });
});
