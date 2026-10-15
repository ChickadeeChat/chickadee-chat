// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { chatClips } from './soundboardChatClips';
import type { ClipAvailability, SoundboardSection, SoundboardTile } from './soundboardSections';

const tile = (id: string, over: Partial<SoundboardTile> = {}): SoundboardTile => ({
  ref: `custom:${id}`,
  source: 'custom',
  clipId: id,
  name: id,
  ...over,
});
const sections: SoundboardSection[] = [
  { key: 'presets', label: 'Presets', tiles: [tile('airhorn', { ref: 'preset:airhorn', source: 'preset' })] },
  { key: 'own', label: 'Me', accent: '#111111', tiles: [tile('a'), tile('b')] },
  {
    key: 'p1',
    label: 'Ada',
    accent: '#222222',
    tiles: [
      tile('a', { peerOwned: true, icon: 'bell' }),
      tile('c', { peerOwned: true, icon: 'bell' }),
      tile('d', { peerOwned: true }),
      tile('e', { peerOwned: true }),
    ],
  },
];
const availabilityOf = (hash: string): ClipAvailability => (hash === 'd' ? 'syncing' : hash === 'e' ? 'unavailable' : 'ready');
const refs = (clips: { ref: string }[]): string[] => clips.map((c) => c.ref);

describe('chatClips', () => {
  it('drops clips that are not ready and dedupes by ref, first owner winning', () => {
    const clips = chatClips(sections, [], true, availabilityOf);
    expect(refs(clips)).toEqual(['preset:airhorn', 'custom:a', 'custom:b', 'custom:c']);
    expect(clips.find((c) => c.ref === 'custom:a')!.owner).toBe('Yours');
  });

  it('labels the owner and carries its colour', () => {
    const clips = chatClips(sections, [], true, availabilityOf);
    expect(clips.map((c) => c.owner)).toEqual(['Preset', 'Yours', 'Yours', "Ada's"]);
    expect(clips[0]!.ownerColor).toBeUndefined();
    expect(clips[3]!.ownerColor).toBe('#222222');
  });

  it('puts recents first in recency order, then panel order', () => {
    const clips = chatClips(sections, ['custom:c', 'gone:x', 'preset:airhorn'], true, availabilityOf);
    expect(refs(clips)).toEqual(['custom:c', 'preset:airhorn', 'custom:a', 'custom:b']);
  });

  it('drops a peer icon when peer icons are hidden', () => {
    expect(chatClips(sections, [], true, availabilityOf).find((c) => c.ref === 'custom:c')!.icon).toBe('bell');
    expect(chatClips(sections, [], false, availabilityOf).find((c) => c.ref === 'custom:c')!.icon).toBeUndefined();
  });
});
