import type { SoundboardIconName } from '@chickadee/shared';

// Eagerly resolve all preset clips bundled in assets/soundboard-presets/ — same
// build, same bytes, same hash on every peer, so presets need no P2P sync at
// all (only custom clips do). Binary audio needs `?url` (a resolved asset URL
// Vite emits as a separate hashed file), unlike RoomIcon.tsx's `?raw` SVGs
// (text, inlined) — proven to resolve correctly in the packaged file://
// build the same way lib/trayIcon.ts's plain logo import already does.
const clipModules = import.meta.glob('../assets/soundboard-presets/*.{ogg,mp3}', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export interface PresetClip {
  id: string;
  name: string;
  url: string;
  /** Fixed tile icon. Absent for an unmapped preset, which then renders the fallback glyph. */
  icon?: SoundboardIconName;
}

/**
 * Preset id -> tile icon. Presets aren't user-configurable, so their icons are
 * fixed here rather than stored anywhere. Kept beside the glob deliberately:
 * adding a preset is then one file — drop the `.mp3` in and add its line here.
 * An id with no entry degrades to the fallback glyph at RUNTIME rather than
 * breaking anything, so a missing icon can never take the popover down; a test
 * asserts every preset is mapped, because that graceful degradation is exactly
 * what would otherwise let a forgotten entry ship as the one generic tile in an
 * otherwise iconed grid.
 */
const PRESET_ICONS: Record<string, SoundboardIconName> = {
  'air-horn': 'megaphone',
  aww: 'heart',
  correct: 'thumbs-up',
  countdown: 'alarm-clock',
  elevator: 'music',
  'golf-clap': 'trophy',
  incorrect: 'thumbs-down',
  rimshot: 'drum',
  'sad-violin': 'guitar',
  trombone: 'music-4',
};

/** 'air-horn' -> 'Air Horn' — a cosmetic display-name guess, not a slug/identity. */
export function prettifyName(id: string): string {
  const words = id.replace(/[_-]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'Sound';
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

function idFromPath(path: string): string {
  const filename = path.split('/').pop() ?? path;
  return filename.replace(/\.(ogg|mp3)$/, '');
}

export const PRESET_CLIPS: PresetClip[] = Object.keys(clipModules)
  .map((path) => {
    const id = idFromPath(path);
    return { id, name: prettifyName(id), url: clipModules[path], icon: PRESET_ICONS[id] };
  })
  .sort((a, b) => a.name.localeCompare(b.name));

/** Built once at module scope: preset lookup happens per play and per rendered section, so a linear scan was pure waste. */
export const PRESET_BY_ID: ReadonlyMap<string, PresetClip> = new Map(PRESET_CLIPS.map((c) => [c.id, c] as const));

export function getPresetUrl(id: string): string | undefined {
  return PRESET_BY_ID.get(id)?.url;
}
