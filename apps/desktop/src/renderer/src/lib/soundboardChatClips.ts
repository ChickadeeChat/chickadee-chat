import type { SoundboardIconName } from '@chickadee/shared';
import { readPresence } from './presence';
import { readSetting, store } from './settings';
import { PRESET_CLIPS } from './soundboardAssets';
import { readSoundboardLibrary } from './soundboardLibrary';
import { recentClipRefs } from './soundboardRecents';
import type { SoundboardClipSource } from './soundboardRefs';
import {
  buildSoundboardSections,
  collectPeerGroups,
  type ClipAvailability,
  type SoundboardSection,
} from './soundboardSections';
import { resolveAccentColor } from './userColors';

/** A clip the chat's `/sb` picker can play. */
export interface ChatClip {
  ref: string;
  source: SoundboardClipSource;
  clipId: string;
  name: string;
  icon?: SoundboardIconName;
  owner: string;
  ownerColor?: string;
}

/** Every clip the panel could play, once each, recent plays first and then panel order. */
export function chatClips(
  sections: readonly SoundboardSection[],
  recents: readonly string[],
  peerIconsShown: boolean,
): ChatClip[] {
  const byRef = new Map<string, ChatClip>();
  for (const section of sections) {
    const owner = section.key === 'presets' ? 'Preset' : section.key === 'own' ? 'Yours' : `${section.label}'s`;
    for (const tile of section.tiles) {
      if (tile.availability !== 'ready' || byRef.has(tile.ref)) continue;
      byRef.set(tile.ref, {
        ref: tile.ref,
        source: tile.source,
        clipId: tile.clipId,
        name: tile.name,
        icon: tile.peerOwned && !peerIconsShown ? undefined : tile.icon,
        owner,
        ownerColor: section.accent,
      });
    }
  }
  const recent = recents.flatMap((ref) => byRef.get(ref) ?? []);
  const rest = [...byRef.values()].filter((c) => !recents.includes(c.ref));
  return [...recent, ...rest];
}

/** Built on demand from reads, so the composer holds no subscription for a picker that is rarely open. */
export function readChatClips(availabilityOf: (hash: string) => ClipAvailability): ChatClip[] {
  const library = readSoundboardLibrary();
  const sections = buildSoundboardSections({
    presets: PRESET_CLIPS,
    selfName: readSetting('displayName'),
    selfAccent: resolveAccentColor(readSetting('accentColor'), store.getUserId()),
    presetsEnabled: readSetting('soundboardPresetsEnabled'),
    customEnabled: readSetting('soundboardCustomEnabled'),
    peerSoundsEnabled: readSetting('soundboardShowPeerSounds'),
    peerColorsEnabled: readSetting('soundboardShowPeerColors'),
    ownClips: library.active,
    ownGroups: library.groups,
    peerGroups: collectPeerGroups(readPresence().peers),
    availability: availabilityOf,
  });
  return chatClips(sections, recentClipRefs(), readSetting('soundboardShowPeerIcons'));
}
