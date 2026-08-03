import type { Peer, SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import { clipRef, type SoundboardClipSource } from './soundboardRefs';

/**
 * The trigger popover's content model, kept pure and out of the component.
 *
 * The popover previously built four near-identical tile-rendering blocks
 * (presets, own-flat, own-grouped, per-peer) inline. Collapsing them into one
 * ordered list of sections is what lets search and the recents row be a filter
 * and a prepend rather than a fifth and sixth copy of the same JSX — and it
 * makes the whole thing testable without rendering React.
 */

export interface SoundboardTile {
  /** `${source}:${id}` — the stable identity used for recents and dedupe. */
  ref: string;
  source: SoundboardClipSource;
  clipId: string;
  name: string;
  /** False only for a peer clip whose bytes this device hasn't synced yet. */
  available: boolean;
}

export interface SoundboardSection {
  key: string;
  label: string;
  /** A category sub-heading nested under "My Sounds", rendered smaller. */
  sub?: boolean;
  tiles: SoundboardTile[];
}

interface PeerClip {
  hash: string;
  name: string;
}

export interface PeerCategoryGroup {
  key: string;
  peerName: string;
  category: string;
  clips: PeerClip[];
}

export interface OwnCategoryGroup {
  categoryId: string;
  categoryName: string;
  clips: SoundboardLibraryClip[];
}

/**
 * One group per (peer, shared category) — e.g. "Alice: Party Sounds" — so a
 * peer's clips are always attributed, never pooled anonymously. Deliberately
 * NOT deduped across peers by hash (unlike the sync layer's
 * planMissingClipFetches, which dedupes fetches to one possessor per hash for
 * bandwidth — a display-layer concern, not this one): two peers sharing
 * byte-identical audio each get their own attributed group.
 */
export function collectPeerCategoryGroups(peers: readonly Peer[]): PeerCategoryGroup[] {
  const groups: PeerCategoryGroup[] = [];
  const byKey = new Map<string, PeerCategoryGroup>();
  for (const peer of peers) {
    for (const clip of peer.soundboardClips) {
      const key = `${peer.id}:${clip.category}`;
      let group = byKey.get(key);
      if (!group) {
        group = { key, peerName: peer.displayName, category: clip.category, clips: [] };
        byKey.set(key, group);
        groups.push(group);
      }
      group.clips.push({ hash: clip.hash, name: clip.name });
    }
  }
  return groups;
}

/** Own active clips grouped by category, preserving the caller's clip order (which is `activeClips`' display order). */
export function collectOwnCategoryGroups(
  ownClips: readonly SoundboardLibraryClip[],
  categories: readonly SoundboardCategory[],
): OwnCategoryGroup[] {
  const nameById = new Map(categories.map((c) => [c.id, c.name] as const));
  const byId = new Map<string, OwnCategoryGroup>();
  const order: string[] = [];
  for (const clip of ownClips) {
    let group = byId.get(clip.categoryId);
    if (!group) {
      group = { categoryId: clip.categoryId, categoryName: nameById.get(clip.categoryId) ?? 'Sounds', clips: [] };
      byId.set(clip.categoryId, group);
      order.push(clip.categoryId);
    }
    group.clips.push(clip);
  }
  return order.map((id) => byId.get(id)!);
}

export interface BuildSectionsInput {
  presets: readonly { id: string; name: string }[];
  presetsEnabled: boolean;
  customEnabled: boolean;
  ownGroups: readonly OwnCategoryGroup[];
  peerGroups: readonly PeerCategoryGroup[];
  availableHashes: ReadonlySet<string>;
  /** Most-recent-first clip refs; unresolvable ones are skipped, not dropped from the caller's persisted list. */
  recentRefs?: readonly string[];
  recentCap?: number;
}

/**
 * Build the ordered section list the popover renders. Own and preset tiles are
 * always available (you have the bytes by definition); only peer tiles can be
 * mid-sync.
 *
 * The Recent section is derived from the tiles this build already produced, so
 * a ref pointing at a clip that is no longer reachable — the peer left, the
 * owner deactivated its category, presets were switched off — simply doesn't
 * resolve and is skipped. That keeps recents self-healing without the caller
 * having to prune its persisted list every time the room changes.
 */
export function buildSoundboardSections(input: BuildSectionsInput): SoundboardSection[] {
  const { presets, presetsEnabled, customEnabled, ownGroups, peerGroups, availableHashes } = input;
  const sections: SoundboardSection[] = [];

  if (presetsEnabled && presets.length > 0) {
    sections.push({
      key: 'presets',
      label: 'Presets',
      tiles: presets.map((p) => ({
        ref: clipRef('preset', p.id),
        source: 'preset' as const,
        clipId: p.id,
        name: p.name,
        available: true,
      })),
    });
  }

  if (customEnabled) {
    const ownTile = (clip: SoundboardLibraryClip): SoundboardTile => ({
      ref: clipRef('custom', clip.hash),
      source: 'custom',
      clipId: clip.hash,
      name: clip.name,
      available: true,
    });

    if (ownGroups.length === 1) {
      // A single category needs no sub-heading — "My Sounds" already says it.
      sections.push({ key: 'own', label: 'My Sounds', tiles: ownGroups[0].clips.map(ownTile) });
    } else if (ownGroups.length > 1) {
      sections.push({ key: 'own', label: 'My Sounds', tiles: [] });
      for (const group of ownGroups) {
        sections.push({
          key: `own:${group.categoryId}`,
          label: group.categoryName,
          sub: true,
          tiles: group.clips.map(ownTile),
        });
      }
    }

    for (const group of peerGroups) {
      sections.push({
        key: group.key,
        label: `${group.peerName}: ${group.category}`,
        tiles: group.clips.map((clip) => ({
          ref: clipRef('custom', clip.hash),
          source: 'custom' as const,
          clipId: clip.hash,
          name: clip.name,
          available: availableHashes.has(clip.hash),
        })),
      });
    }
  }

  const recent = buildRecentSection(sections, input.recentRefs, input.recentCap);
  return recent ? [recent, ...sections] : sections;
}

function buildRecentSection(
  sections: readonly SoundboardSection[],
  recentRefs: readonly string[] | undefined,
  cap: number | undefined,
): SoundboardSection | null {
  if (!recentRefs || recentRefs.length === 0) return null;
  const byRef = new Map<string, SoundboardTile>();
  for (const section of sections) {
    for (const tile of section.tiles) {
      if (!byRef.has(tile.ref)) byRef.set(tile.ref, tile);
    }
  }
  const tiles: SoundboardTile[] = [];
  for (const ref of recentRefs) {
    const tile = byRef.get(ref);
    if (tile) tiles.push(tile);
    if (cap !== undefined && tiles.length >= cap) break;
  }
  return tiles.length > 0 ? { key: 'recent', label: 'Recent', tiles } : null;
}

/**
 * Filter sections to one flat "Search Results" section.
 *
 * Matches a tile on its own name OR its section label. Because a peer section's
 * label is already `"<peer>: <category>"`, that one rule covers searching by
 * peer name and by category name with no extra fields on the tile.
 *
 * Results are deduped by ref: two peers advertising the same hash are correctly
 * two attributed tiles in the grouped view, but would be a confusing duplicate
 * once attribution is stripped in a flat list.
 *
 * An empty/whitespace query returns the input ARRAY ITSELF, so the common case
 * of an unfiltered popover creates no new identity for React to reconcile.
 */
export function filterSoundboardSections(sections: SoundboardSection[], query: string): SoundboardSection[] {
  const q = query.trim().toLowerCase();
  if (!q) return sections;

  const tiles: SoundboardTile[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    if (section.key === 'recent') continue; // its tiles already appear in their own sections
    const labelMatches = section.label.toLowerCase().includes(q);
    for (const tile of section.tiles) {
      if (!labelMatches && !tile.name.toLowerCase().includes(q)) continue;
      if (seen.has(tile.ref)) continue;
      seen.add(tile.ref);
      tiles.push(tile);
    }
  }
  return tiles.length > 0 ? [{ key: 'search', label: 'Search Results', tiles }] : [];
}
