import { sanitizeAccentColor, type Peer, type SoundboardGroup, type SoundboardIconName, type SoundboardKeybindDisplay, type SoundboardLibraryClip } from '@chickadee/shared';
import { clipRef, type SoundboardClipSource } from './soundboardRefs';
import { resolveAccentColor } from './userColors';

/**
 * The trigger panel's content model, kept pure and out of the component.
 *
 * The panel previously built four near-identical tile-rendering blocks
 * (presets, own-flat, own-grouped, per-peer) inline. Collapsing them into one
 * ordered list of sections is what lets search be a filter over that model
 * rather than a fifth copy of the same JSX — and it makes the whole thing
 * testable without rendering React.
 *
 * One section per OWNER, never per group: groups are a local
 * organization tool that stops at the Settings manager. Per-clip icons and
 * colours already carry the visual grouping a header used to, and splitting one
 * person's clips across several headers made the panel read as a list of
 * groups rather than of people — which is the attribution that matters in a
 * room. It is also what makes an uncapped number of groups safe: the old
 * 2-group cap was partly a bound on headers per peer.
 */

export interface SoundboardTile {
  /** `${source}:${id}` — the stable identity used for React keys and search dedupe. */
  ref: string;
  source: SoundboardClipSource;
  clipId: string;
  name: string;
  /** False only for a peer clip whose bytes this device hasn't synced yet. */
  available: boolean;
  /**
   * Tile icon name — fixed for a preset, chosen by the owner for a custom clip
   * (and carried over the wire, so a peer's clips show the icon THEY picked).
   * Absent means none; renderers must resolve it through `resolveSoundboardIcon`,
   * which falls back rather than returning undefined.
   */
  icon?: SoundboardIconName;
  /**
   * Identity colour of whoever owns this clip — the local user for "My
   * Sounds", the advertising peer for a peer section. Absent for presets,
   * which belong to nobody and keep the default blaze outline.
   */
  accent?: string;
  /**
   * Custom button surface colour the clip's OWNER picked — advertised over the
   * wire like `icon`, so a clip looks the same on every screen.
   */
  color?: string;
  /**
   * Someone else's clip, not this user's own or a preset. Carried on the TILE
   * rather than read off the section because search flattens every section into
   * one, which is exactly where the peer-display toggles would otherwise stop
   * applying.
   */
  peerOwned?: boolean;
  /**
   * Owning group name. Never rendered — it is the only thing keeping search
   * by group alive now that a section is headed by an owner rather than by
   * "<peer>: <group>".
   */
  group?: string;
  /**
   * Accelerator bound to this clip's current trigger position, if any. Own
   * active clips only: positions index into the local active-clip list, so a
   * preset or a peer's clip has nothing to show. Presentation only — the
   * binding itself stays positional.
   */
  keybind?: string;
}

export interface SoundboardSection {
  key: string;
  label: string;
  /** The owner's identity colour, tinting the label. Absent for presets and search results, which belong to nobody. */
  accent?: string;
  /**
   * Identity this section is collapsed under in `soundboardHiddenSections` —
   * a peer's stable userId, never `key` (a session id, reminted per socket, so
   * a collapse keyed on it would forget itself on the peer's next reconnect).
   * Absent for search results, which are somebody else's clips by definition.
   */
  hideKey?: string;
  tiles: SoundboardTile[];
}

interface PeerClip {
  hash: string;
  name: string;
  icon?: SoundboardIconName;
  group: string;
  color?: string;
}

export interface PeerGroup {
  key: string;
  /** Stable across reconnects, unlike `key` — see SoundboardSection.hideKey. */
  userId: string;
  peerName: string;
  /** The owning peer's resolved identity colour, shared by every clip in the group. */
  accent: string;
  clips: PeerClip[];
}

/** Equal in everything `collectPeerGroups` reads, so a speaking edge leaves the peer groups alone. */
export const samePeerGroupInputs = (a: readonly Peer[], b: readonly Peer[]): boolean =>
  a.length === b.length &&
  a.every((p, i) => {
    const q = b[i];
    return (
      p === q ||
      (p.id === q.id &&
        p.userId === q.userId &&
        p.displayName === q.displayName &&
        p.accentColor === q.accentColor &&
        p.soundboardClips === q.soundboardClips)
    );
  });

/**
 * One group per peer, holding every clip they advertise in advertised order
 * (which is their own group-then-clip order). Deliberately NOT deduped
 * across peers by hash (unlike the sync layer's planMissingClipFetches, which
 * dedupes fetches to one possessor per hash for bandwidth — a display-layer
 * concern, not this one): two peers sharing byte-identical audio each get their
 * own attributed group.
 */
export function collectPeerGroups(peers: readonly Peer[]): PeerGroup[] {
  const groups: PeerGroup[] = [];
  const byKey = new Map<string, PeerGroup>();
  for (const peer of peers) {
    for (const clip of peer.soundboardClips) {
      let group = byKey.get(peer.id);
      if (!group) {
        group = {
          key: peer.id,
          userId: peer.userId,
          peerName: peer.displayName,
          // Resolved here rather than per clip: it's the same value for every
          // clip a peer advertises, and resolveAccentColor re-validates the
          // wire accent (a Space may point at any signaling URL).
          accent: resolveAccentColor(peer.accentColor, peer.userId),
          clips: [],
        };
        byKey.set(peer.id, group);
        groups.push(group);
      }
      group.clips.push({
        hash: clip.hash,
        name: clip.name,
        icon: clip.icon,
        group: clip.group,
        color: clipColor(clip.color),
      });
    }
  }
  return groups;
}

/**
 * A clip's own colour, or none — deliberately NOT resolveAccentColor, whose
 * fallback would paint a derived fill on a clip nobody coloured. `useSignaling`
 * writes peer clips into `peers` verbatim and a Space may point at ANY signaling
 * URL, so this is the same defense-in-depth the accent/avatar render sites
 * already do: unvalidated, the value reaches a `style` attribute and feeds
 * `contrastInk`'s parseInt NaN channels.
 */
function clipColor(color: string | undefined): string | undefined {
  return sanitizeAccentColor(color) || undefined;
}

export interface BuildSectionsInput {
  presets: readonly { id: string; name: string; icon?: SoundboardIconName }[];
  /** The local user's display name — their own section's heading, symmetric with a peer's. */
  selfName: string;
  /** The local user's identity colour, applied to their heading and every own tile. */
  selfAccent: string;
  presetsEnabled: boolean;
  customEnabled: boolean;
  /** Peer clips specifically — off hides other users' shared clips; presets and own sounds are unaffected. */
  peerSoundsEnabled?: boolean;
  /** Off drops the colour a peer picked for their own clip, leaving it the default surface. Own clips keep theirs. */
  peerColorsEnabled?: boolean;
  /** `activeClips`' ordered list — already group-then-clip, which IS the display order. */
  ownClips: readonly SoundboardLibraryClip[];
  /** Only for resolving each own clip's group NAME onto its hidden search field. */
  ownGroups: readonly SoundboardGroup[];
  /** Trigger key per own-clip hash (see positionKeysByHash); empty when the tiles shouldn't show one. */
  ownKeybinds?: Readonly<Record<string, string>>;
  /**
   * Per-POSITION tile colours when the user colours by position, else null/absent.
   * Indexed rather than keyed by hash because `ownClips` IS the positional list;
   * a non-null array is the COMPLETE answer, so a blank entry means no colour
   * rather than falling back to the clip's own.
   */
  ownPositionColors?: readonly string[] | null;
  peerGroups: readonly PeerGroup[];
  availableHashes: ReadonlySet<string>;
}

/**
 * Build the ordered section list the panel renders. Own and preset tiles are
 * always available (you have the bytes by definition); only peer tiles can be
 * mid-sync.
 */
export function buildSoundboardSections(input: BuildSectionsInput): SoundboardSection[] {
  const { presets, selfName, selfAccent, presetsEnabled, customEnabled, peerSoundsEnabled = true, peerColorsEnabled = true, ownClips, ownGroups, ownKeybinds, ownPositionColors, peerGroups, availableHashes } = input;
  const sections: SoundboardSection[] = [];

  if (presetsEnabled && presets.length > 0) {
    sections.push({
      key: 'presets',
      label: 'Presets',
      hideKey: 'presets',
      tiles: presets.map((p) => ({
        ref: clipRef('preset', p.id),
        source: 'preset' as const,
        clipId: p.id,
        name: p.name,
        available: true,
        icon: p.icon,
      })),
    });
  }

  if (customEnabled) {
    if (ownClips.length > 0) {
      const groupNameById = new Map(ownGroups.map((c) => [c.id, c.name] as const));
      sections.push({
        key: 'own',
        label: selfName,
        accent: selfAccent,
        hideKey: 'own',
        tiles: ownClips.map((clip, position) => ({
          ref: clipRef('custom', clip.hash),
          source: 'custom' as const,
          clipId: clip.hash,
          name: clip.name,
          available: true,
          icon: clip.icon,
          accent: selfAccent,
          color: clipColor(ownPositionColors ? ownPositionColors[position] : clip.color),
          group: groupNameById.get(clip.groupId),
          keybind: ownKeybinds?.[clip.hash],
        })),
      });
    }

    if (peerSoundsEnabled) {
      for (const group of peerGroups) {
        sections.push({
          key: group.key,
          label: group.peerName,
          accent: group.accent,
          hideKey: group.userId,
          tiles: group.clips.map((clip) => ({
            ref: clipRef('custom', clip.hash),
            source: 'custom' as const,
            clipId: clip.hash,
            name: clip.name,
            available: availableHashes.has(clip.hash),
            icon: clip.icon,
            accent: group.accent,
            color: peerColorsEnabled ? clip.color : undefined,
            peerOwned: true,
            group: clip.group,
          })),
        });
      }
    }
  }

  return sections;
}

/**
 * Whether this section drops the icon slot because its OWNER set no icon on any
 * of their clips.
 *
 * Such a section renders a wall of identical fallback glyphs standing over the
 * names that actually identify the clips — a taller tile carrying no
 * information. Dropping the slot gives that owner the compact label-only tile
 * instead, per section rather than per panel, since one peer's blank library
 * says nothing about the next one's.
 *
 * Two things outrank an information-free glyph, because both LOSE information
 * instead: with the label suppressed there is nothing left to identify a clip
 * by (an empty pad is worse than a repeated glyph), and with the trigger key
 * rendered into that slot the fallback glyph isn't what's in it.
 */
export function sectionDropsIcons(
  section: SoundboardSection,
  labelsShown: boolean,
  keybindDisplay: SoundboardKeybindDisplay,
): boolean {
  if (!labelsShown || keybindDisplay === 'icon') return false;
  return !section.tiles.some((tile) => tile.icon !== undefined);
}

/**
 * Filter sections to one flat "Search Results" section.
 *
 * Matches a tile on its own name, its section label (the owner) or its hidden
 * `group` field. Group is a tile field rather than part of the label
 * because a section is headed by an owner now — without it, searching a
 * group name would silently stop working exactly as it starts mattering
 * more, since one peer can put up to 25 clips in a single block.
 *
 * Results are deduped by ref: two peers advertising the same hash are correctly
 * two attributed tiles in the grouped view, but would be a confusing duplicate
 * once attribution is stripped in a flat list.
 *
 * An empty/whitespace query returns the input ARRAY ITSELF, so the common case
 * of an unfiltered panel creates no new identity for React to reconcile.
 */
export function filterSoundboardSections(sections: SoundboardSection[], query: string): SoundboardSection[] {
  const q = query.trim().toLowerCase();
  if (!q) return sections;

  const tiles: SoundboardTile[] = [];
  const seen = new Set<string>();
  for (const section of sections) {
    const labelMatches = section.label.toLowerCase().includes(q);
    for (const tile of section.tiles) {
      if (!labelMatches && !tile.name.toLowerCase().includes(q) && !tile.group?.toLowerCase().includes(q)) continue;
      if (seen.has(tile.ref)) continue;
      seen.add(tile.ref);
      tiles.push(tile);
    }
  }
  return tiles.length > 0 ? [{ key: 'search', label: 'Search Results', tiles }] : [];
}
