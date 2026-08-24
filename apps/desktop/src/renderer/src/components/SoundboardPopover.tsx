import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Peer, SoundboardCategory, SoundboardLibraryClip } from '@chickadee/shared';
import { ChevronMenu } from './ChevronMenu';
import { PRESET_CLIPS } from '../lib/soundboardAssets';
import { resolveSoundboardIcon } from '../lib/soundboardIcons';
import {
  buildSoundboardSections,
  collectOwnCategoryGroups,
  collectPeerCategoryGroups,
  filterSoundboardSections,
} from '../lib/soundboardSections';
import type { SoundboardClipSource } from '../lib/soundboardPlayer';

/** Global (not per-clip) UI cooldown — mirrors ReactionPopover's spam guard so mashing any tile can't fire faster than one clip/second. */
const SOUNDBOARD_COOLDOWN_MS = 1000;

/**
 * Fixed width, deliberately not `max-content`. ChevronMenu re-measures and
 * re-centres on every `children` change, so an auto-width popover would jump
 * horizontally on every keystroke as search filters the list. Pinning it also
 * skips the measure pass entirely.
 *
 * MUST stay in lockstep with `.soundboard-pop`'s `max-width` in styles.css: a
 * CSS max-width CLAMPS the inline width ChevronMenu applies, so bumping this
 * number alone changes nothing visible. 400 fits 5 tile columns; the app's
 * minimum window width is 760, so it can't overflow.
 */
const SOUNDBOARD_POPOVER_WIDTH = 400;

interface SoundboardPopoverProps {
  /** This user's own clips currently in a SHARED category (see useSoundboardLibrary.activeOwnClips) — inactive clips never appear here. */
  ownClips: SoundboardLibraryClip[];
  ownCategories: SoundboardCategory[];
  peers: Peer[];
  presetsEnabled: boolean;
  /** Custom clips specifically — off hides both "My Sounds" and peers' clips; presets are unaffected. */
  customEnabled: boolean;
  /** Show a glyph on each tile. Off centres the label instead; tile size is identical either way. */
  iconsEnabled: boolean;
  /** The local user's identity colour — outlines their own clips' tiles. Peers' come off their presence entry. */
  selfAccent: string;
  onTrigger: (source: SoundboardClipSource, clipId: string) => void;
  onClose: () => void;
  anchorRect: DOMRect;
}

/**
 * The Soundboard button's popover: presets (bundled, no sync needed), your own
 * active clips, and other peers' shared clips attributed by peer and category
 * (dimmed until this device has synced their bytes).
 *
 * The content model is built by lib/soundboardSections.ts rather than inline —
 * search is then a filter over that model instead of a fourth copy of the tile
 * JSX. "My Sounds" and peer sections are gated by `customEnabled`, independent
 * of `presetsEnabled`.
 */
export function SoundboardPopover({
  ownClips,
  ownCategories,
  peers,
  presetsEnabled,
  customEnabled,
  iconsEnabled,
  selfAccent,
  onTrigger,
  onClose,
  anchorRect,
}: SoundboardPopoverProps): React.JSX.Element {
  const peerGroups = useMemo(() => collectPeerCategoryGroups(peers), [peers]);
  const ownGroups = useMemo(() => collectOwnCategoryGroups(ownClips, ownCategories), [ownClips, ownCategories]);
  // Two-step so the availability effect below keys on the hash SET, not on
  // array identity: `peers` is rebuilt on every presence message (speaking-state
  // fires on every VAD edge), which would otherwise re-probe the cache on every
  // toggle while the popover is open. Hashes are 64-char hex, so they can never
  // contain the separator.
  const peerHashKey = useMemo(
    () => [...new Set(peerGroups.flatMap((g) => g.clips.map((c) => c.hash)))].join(','),
    [peerGroups],
  );
  const uniquePeerHashes = useMemo(() => (peerHashKey === '' ? [] : peerHashKey.split(',')), [peerHashKey]);
  const [availableHashes, setAvailableHashes] = useState<Set<string>>(new Set());
  const [cooldown, setCooldown] = useState(false);
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  function handleTrigger(source: SoundboardClipSource, clipId: string): void {
    if (cooldown) return;
    onTrigger(source, clipId);
    setCooldown(true);
    setTimeout(() => setCooldown(false), SOUNDBOARD_COOLDOWN_MS);
  }

  useEffect(() => {
    if (!window.chickadee || uniquePeerHashes.length === 0) {
      setAvailableHashes(new Set());
      return;
    }
    let cancelled = false;
    void window.chickadee.soundboard.cache.hasMany(uniquePeerHashes).then((results) => {
      if (cancelled) return;
      const next = new Set<string>();
      uniquePeerHashes.forEach((h, i) => {
        if (results[i]) next.add(h);
      });
      setAvailableHashes(next);
    });
    return () => {
      cancelled = true;
    };
  }, [uniquePeerHashes]);

  const allSections = useMemo(
    () =>
      buildSoundboardSections({
        presets: PRESET_CLIPS,
        selfAccent,
        presetsEnabled,
        customEnabled,
        ownGroups,
        peerGroups,
        availableHashes,
      }),
    [presetsEnabled, customEnabled, selfAccent, ownGroups, peerGroups, availableHashes],
  );
  const sections = useMemo(() => filterSoundboardSections(allSections, query), [allSections, query]);

  // Only worth a search box once there's enough to hunt through.
  const showSearch = allSections.reduce((n, s) => n + s.tiles.length, 0) > 12;

  useEffect(() => {
    if (showSearch) searchInputRef.current?.focus();
  }, [showSearch]);

  return (
    <ChevronMenu
      anchorRect={anchorRect}
      onClose={onClose}
      className={`soundboard-pop menu-surface${iconsEnabled ? ' soundboard-pop--icons' : ''}`}
      snapToControlBar={true}
      width={SOUNDBOARD_POPOVER_WIDTH}
    >
      {showSearch && (
        <div className="search-field__wrap">
          <Search size={12} className="search-field__icon" />
          <input
            ref={searchInputRef}
            type="text"
            className="search-field__input"
            placeholder="Search sounds…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // stopPropagation is load-bearing: without it Escape reaches the
              // window-level listeners and closes the popover (or drops out of
              // fill-screen) instead of just clearing the box.
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
          />
          {query && (
            <button
              className="search-field__clear"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <X size={10} />
            </button>
          )}
        </div>
      )}

      <div className="soundboard-pop__scrollable">
        {sections.length === 0 && (
          <div className="soundboard-pop__empty">
            {query.trim() ? 'No sounds match that search.' : 'No sounds yet — add some in Settings.'}
          </div>
        )}

        {sections.map((section) => (
          <div key={section.key}>
            <div className={`soundboard-pop__section-label${section.sub ? ' soundboard-pop__section-label--sub' : ''}`}>
              {section.label}
            </div>
            {section.tiles.length > 0 && (
              <div className="soundboard-pop__grid">
                {section.tiles.map((tile) => {
                  const disabled = !tile.available || cooldown;
                  const title = !tile.available
                    ? `${tile.name} — syncing…`
                    : cooldown
                      ? 'Cooldown active...'
                      : tile.name;
                  // resolveSoundboardIcon never returns undefined, so a peer on
                  // a newer build naming an icon we don't have degrades to the
                  // fallback glyph instead of crashing the whole popover.
                  const Icon = iconsEnabled ? resolveSoundboardIcon(tile.icon) : null;
                  return (
                    <button
                      key={`${section.key}:${tile.ref}`}
                      className={`soundboard-pop__tile${tile.available ? '' : ' soundboard-pop__tile--unavailable'}${cooldown ? ' soundboard-pop__tile--cooldown' : ''}`}
                      // Whose sound this is, as a colour. Presets carry no
                      // accent, so the var goes unset and the CSS falls back to
                      // blaze — they belong to nobody.
                      style={tile.accent ? ({ '--sb-accent': tile.accent } as React.CSSProperties) : undefined}
                      title={title}
                      disabled={disabled}
                      onClick={() => handleTrigger(tile.source, tile.clipId)}
                    >
                      {/* 16 matches ControlBar's ControlButton exactly — a tile
                          and a Mute/Deafen button read as the same control family. */}
                      {Icon && <Icon size={16} aria-hidden="true" />}
                      <span className="soundboard-pop__tile-label">{tile.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </ChevronMenu>
  );
}
