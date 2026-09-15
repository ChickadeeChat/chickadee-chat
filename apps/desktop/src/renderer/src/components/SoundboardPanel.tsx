import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Music, Search, Settings, X } from 'lucide-react';
import type { Peer, SoundboardGroup, SoundboardKeybindDisplay, SoundboardLibraryClip } from '@chickadee/shared';
import { groupShareState } from '@chickadee/shared';
import { useDividerDrag } from '../hooks/useDividerDrag';
import { PRESET_CLIPS } from '../lib/soundboardAssets';
import { buildSoundboardSections, collectPeerGroups, filterSoundboardSections, sectionDropsIcons } from '../lib/soundboardSections';
import { positionKeysByHash } from '../lib/soundboardPositions';
import type { SoundboardClipSource } from '../lib/soundboardPlayer';
import { BOARD_REST } from '../hooks/useSoundboardPlayback';
import { SoundboardTileButton } from './soundboard/SoundboardTileButton';
import { useSetting } from '../hooks/useSetting';


/** What the server is silencing this client for, if anything: a moderator's mute, or the room's saved switch. */
export type SoundboardBlock = 'muted' | 'room-off' | null;

interface SoundboardPanelProps {
  /** This user's own clips currently marked SHARED (see useSoundboardLibrary.activeOwnClips) — inactive clips never appear here. */
  ownClips: SoundboardLibraryClip[];
  /**
   * The WHOLE local library, active or not. Only the bank chips read it: they
   * need to know which groups hold anything, which the active set cannot
   * say — every group but the current one has nothing in it by definition.
   */
  allOwnClips: SoundboardLibraryClip[];
  ownGroups: SoundboardGroup[];
  /** Turn a whole group on or off — the sounds manager's bulk arm, in the panel. Absent hides the chips. */
  onToggleGroup?: (groupId: string, shared: boolean) => void;
  /**
   * Peer clip hashes currently being pulled (useSoundboardSync). Paired with the
   * cache probe below, this is what lets an unplayable tile say WHICH it is:
   * arriving, or not coming — one dim tile used to mean both.
   */
  pendingHashes?: ReadonlySet<string>;
  peers: Peer[];
  presetsEnabled: boolean;
  /** Custom clips specifically — off hides both "My Sounds" and peers' clips; presets are unaffected. */
  customEnabled: boolean;
  /** Peer clips specifically — off hides other users' shared clips; presets and own sounds are unaffected. */
  peerSoundsEnabled?: boolean;
  /** Off paints peers' tiles the default surface, ignoring the colour their owner picked. Own tiles keep theirs. */
  peerColorsEnabled?: boolean;
  /** Off drops the glyph from peers' tiles only — the panel-wide `iconsEnabled` still decides the grid's geometry. */
  peerIconsEnabled?: boolean;
  /** Off drops the name from peers' tiles only — same division of labour as `peerIconsEnabled`. */
  peerLabelsEnabled?: boolean;
  /** Show a glyph on each tile. Off centres the label instead and shrinks the tile. */
  iconsEnabled: boolean;
  /** Show the sound name on each tile. Off centres the glyph instead (or empty pad if icons are off). */
  labelsEnabled: boolean;
  /** Replace a tile's icon or label with its trigger key, where it has one. */
  keybindDisplay: SoundboardKeybindDisplay;
  /** Index-aligned accelerators for the trigger positions; position N is ownClips[N]. */
  hotkeys: string[];
  /** Group id -> accelerator for bank buttons. */
  groupHotkeys?: Record<string, string>;
  /** Index-aligned tile colours for the same positions when colouring by position, else null. */
  ownPositionColors?: readonly string[] | null;
  /** The local user's display name — heads their own section, exactly as a peer's name heads theirs. */
  selfName: string;
  /** The local user's identity colour — tints their section heading and outlines their tiles. Peers' come off their presence entry. */
  selfAccent: string;
  onTrigger: (source: SoundboardClipSource, clipId: string) => void;
  /** Every rest the gates start, pushed. See useSoundboardPlayback.subscribeRests. */
  subscribeRests: (listener: (key: string, untilMs: number) => void) => () => void;
  /** A moderator has silenced this client's soundboard. Greys the board and says which. */
  block?: SoundboardBlock;
  /** Which side of the room this panel docks on — drives its margins. */
  side?: 'left' | 'right';
  /** Which edge carries the divider. Not derived from `side`: the compact dock
   *  has no room, so its one divider always sits between the two panels. */
  dividerSide?: 'left' | 'right';
  /** Fixed column width in CSS px. */
  panelWidth?: number;
  /** Compact dock only: this panel is the outermost one, so it takes the dock's
   *  elastic role (there is no room to play it). */
  fillDock?: boolean;
  /** Snapshot the values this drag is relative to (App owns them). */
  onDividerStart?: () => void;
  /** Cumulative pointer delta from the drag start, oriented so positive means
   *  this panel grew; commit=true on release. What the drag actually moves —
   *  the room, or the chat panel beside it — is App's call, not this one's. */
  onDividerDrag?: (deltaPx: number, commit: boolean) => void;
  /** Open the soundboard settings tab in SettingsModal. */
  onOpenSettings?: () => void;
}

/**
 * The Soundboard side panel: presets (bundled, no sync needed) and then one
 * section per PERSON — you first, then each peer — headed by their name in
 * their identity colour, holding every clip they currently share (dimmed until
 * this device has synced their bytes).
 *
 * Structurally a sibling of ChatPanel — same shell, same resize handle, same
 * `.content-area` slot — which is what makes it work unchanged in the compact
 * dock, where a floating popover had nothing to anchor to.
 *
 * The content model is built by lib/soundboardSections.ts rather than inline —
 * search is then a filter over that model instead of a fourth copy of the tile
 * JSX. The own and peer sections are gated by `customEnabled`, independent of
 * `presetsEnabled`.
 */
export function SoundboardPanel({
  ownClips,
  allOwnClips,
  ownGroups,
  onToggleGroup,
  pendingHashes,
  peers,
  presetsEnabled,
  customEnabled,
  peerSoundsEnabled = true,
  peerColorsEnabled = true,
  peerIconsEnabled = true,
  peerLabelsEnabled = true,
  iconsEnabled,
  labelsEnabled,
  keybindDisplay,
  hotkeys,
  groupHotkeys,
  ownPositionColors,
  selfName,
  selfAccent,
  onTrigger,
  subscribeRests,
  block = null,
  side,
  dividerSide,
  panelWidth,
  fillDock,
  onDividerStart,
  onDividerDrag,
  onOpenSettings,
}: SoundboardPanelProps): React.JSX.Element {
  // A divider on the panel's LEFT edge grows it with a leftward drag; on the
  // right it is the mirror image.
  const growSign = dividerSide === 'right' ? 1 : -1;
  const { handleDragStart } = useDividerDrag({
    onStart: () => onDividerStart?.(),
    onDrag: (dx, commit) => onDividerDrag?.(growSign * dx, commit),
  });

  const peerGroups = useMemo(() => collectPeerGroups(peers), [peers]);
  // ownClips IS the positional list (App passes activeOwnClips, the same array
  // the bindings index into), so this is the whole translation from positions
  // to tiles. Empty while the feature is off, so no tile carries a key it
  // wouldn't render.
  const ownKeybinds = useMemo(
    () => (keybindDisplay === 'off' ? {} : positionKeysByHash(ownClips, hotkeys)),
    [keybindDisplay, ownClips, hotkeys],
  );
  // Two-step so the availability effect below keys on the hash SET, not on
  // array identity: `peers` is rebuilt on every presence message (speaking-state
  // fires on every VAD edge), which would otherwise re-probe the cache on every
  // toggle. Load-bearing here in a way it never quite was in the popover — the
  // panel stays mounted for as long as it is open, not for one menu's lifetime.
  // Hashes are 64-char hex, so they can never contain the separator.
  const peerHashKey = useMemo(
    () => [...new Set(peerGroups.flatMap((g) => g.clips.map((c) => c.hash)))].join(','),
    [peerGroups],
  );
  const uniquePeerHashes = useMemo(() => (peerHashKey === '' ? [] : peerHashKey.split(',')), [peerHashKey]);
  const [availableHashes, setAvailableHashes] = useState<Set<string>>(new Set());
  /** Bumped when a peer clip's bytes land in the cache, to re-run the availability probe. */
  const [syncedNonce, setSyncedNonce] = useState(0);
  // Read here rather than passed down: collapsing a section persists and does
  // nothing else, so App has no part in it.
  const [hiddenSections, setHiddenSections] = useSetting('soundboardHiddenSections');
  /**
   * key -> when it may be pressed again; BOARD_REST covers every tile. Written
   * ONLY from the gates' own pushes, never inferred from a click, so it cannot
   * drift from what the gates will actually accept.
   */
  const [restUntil, setRestUntil] = useState<Record<string, number>>({});
  const [query, setQuery] = useState('');
  // Read here rather than passed down, exactly like hiddenSections above: muting
  // a peer's sounds persists and does nothing else.
  const [mutedUsers, setMutedUsers] = useSetting('soundboardMutedUsers');

  function toggleSection(hideKey: string): void {
    setHiddenSections(
      hiddenSections.includes(hideKey) ? hiddenSections.filter((k) => k !== hideKey) : [...hiddenSections, hideKey],
    );
  }

  // Two greyouts, one look. The bucket genuinely blocks every tile, so it greys
  // every tile; the repeat gate blocks one clip, so it greys one. Both arrive
  // from the gates themselves (see subscribeRests), which is what makes a tile
  // grey for exactly as long as pressing it would be refused — including rests
  // this panel never saw start, from a hotkey, a MIDI pad or a peer.
  useEffect(
    () =>
      subscribeRests((key, untilMs) =>
        setRestUntil((prev) => {
          const at = Date.now();
          // Pruned on write, like the gate's own map: nothing else revisits the
          // entry of a clip that is never pressed again.
          const next: Record<string, number> = {};
          for (const [k, until] of Object.entries(prev)) if (until > at) next[k] = until;
          next[key] = untilMs;
          return next;
        }),
      ),
    [subscribeRests],
  );

  function toggleMute(userId: string): void {
    setMutedUsers(mutedUsers.includes(userId) ? mutedUsers.filter((id) => id !== userId) : [...mutedUsers, userId]);
  }

  // Nothing ticks: this wakes once, at the SOONEST deadline, purely to drop the
  // rest that just lapsed and let its tiles render enabled again.
  useEffect(() => {
    const at = Date.now();
    const future = Object.values(restUntil).filter((until) => until > at);
    if (future.length === 0) return;
    const id = setTimeout(() => {
      const t = Date.now();
      setRestUntil((prev) => {
        const next: Record<string, number> = {};
        for (const [k, until] of Object.entries(prev)) if (until > t) next[k] = until;
        // A fresh object even when nothing lapsed, so this effect always re-runs
        // and re-arms. Normally unreachable (the timer is set to the soonest
        // deadline), but a backwards clock jump would otherwise strand the
        // greyout with no timer left to clear it. One spare render beats that.
        return Object.keys(next).length === Object.keys(prev).length ? { ...prev } : next;
      });
    }, Math.min(...future) - at);
    return () => clearTimeout(id);
  }, [restUntil]);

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
  }, [uniquePeerHashes, syncedNonce]);

  // A completed sync doesn't move uniquePeerHashes, so without this the probe
  // above never re-runs for it and a tile that finished downloading while the
  // panel is open stays dim and disabled at "syncing..." until the roster
  // changes or the panel remounts. Re-probing rather than patching the set
  // directly keeps that effect the ONE writer — a patch would be clobbered by
  // a probe resolving just after it.
  useEffect(() => window.chickadee?.soundboard.cache.onAdded(() => setSyncedNonce((n) => n + 1)), []);

  const allSections = useMemo(
    () =>
      buildSoundboardSections({
        presets: PRESET_CLIPS,
        selfName,
        selfAccent,
        presetsEnabled,
        customEnabled,
        peerSoundsEnabled,
        peerColorsEnabled,
        ownClips,
        ownGroups,
        ownKeybinds,
        ownPositionColors,
        peerGroups,
        availableHashes,
      }),
    [presetsEnabled, customEnabled, peerSoundsEnabled, peerColorsEnabled, selfName, selfAccent, ownClips, ownGroups, ownKeybinds, ownPositionColors, peerGroups, availableHashes],
  );
  const sections = useMemo(() => filterSoundboardSections(allSections, query), [allSections, query]);

  // Only worth a search box once there's enough to hunt through. Deliberately
  // NOT autofocused: the popover grabbed focus because it was a transient menu,
  // but a persistent panel stealing the caret on every mount is just wrong.
  const showSearch = allSections.reduce((n, s) => n + s.tiles.length, 0) > 12;

  // Only groups holding something: an empty one has nothing to switch on.
  // Below two there is nothing to arrange, so the row is hidden entirely rather
  // than shown with one inert chip — the "earn your space" rule the search field
  // follows. State comes from the same groupShareState the sounds manager
  // reads, so the two controls can never disagree about what a group is.
  const banks = useMemo(
    () =>
      ownGroups
        .map((cat) => ({ ...cat, state: groupShareState(allOwnClips, cat.id) }))
        .filter((cat) => cat.state !== 'empty'),
    [ownGroups, allOwnClips],
  );
  const showBanks = customEnabled && onToggleGroup !== undefined && banks.length > 1;

  const banksRef = useRef<HTMLDivElement | null>(null);
  // React attaches wheel listeners passively, so preventDefault only lands here.
  useEffect(() => {
    const el = banksRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0 || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [showBanks, banks.length]);

  // One clock read for the whole render, so every tile agrees about `now`.
  const renderedAt = Date.now();
  const boardResting = (restUntil[BOARD_REST] ?? 0) > renderedAt;

  return (
    <div
      className={`soundboard-panel side-panel${side === 'left' ? ' side-panel--left' : ''}${iconsEnabled ? ' soundboard-panel--icons' : ''}${labelsEnabled ? ' soundboard-panel--labels' : ''}${fillDock ? ' side-panel--fill' : ''}`}
      style={{ '--panel-width': panelWidth } as React.CSSProperties}
    >
      {onDividerDrag && (
        <div
          className={`resize-handle side-panel__divider side-panel__divider--${dividerSide ?? 'left'}`}
          onPointerDown={handleDragStart}
          title="Drag to resize soundboard"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize soundboard panel"
        />
      )}

      {block !== null && (
        <div className="soundboard-panel__notice" role="status">
          {block === 'room-off'
            ? 'The soundboard is switched off for this room.'
            : 'A moderator has muted your soundboard in this room.'}
        </div>
      )}

      {showBanks && (
        <div ref={banksRef} className="soundboard-panel__banks" role="group" aria-label="Sound banks">
          {banks.map((bank) => {
            // Only a fully-off group turns ON — Active and Partial both turn the
            // whole thing off, the tri-state behaviour the manager's button has.
            const turnsOn = bank.state === 'none';
            const groupKey = groupHotkeys?.[bank.id];
            return (
              <button
                key={bank.id}
                type="button"
                className={`seg-btn soundboard-panel__bank${bank.state === 'none' ? '' : ` seg-btn--soundboard-${bank.state === 'all' ? 'active' : 'partial'}`}`}
                aria-pressed={!turnsOn}
                title={`${turnsOn ? 'Activate' : 'Deactivate'} every sound in "${bank.name}"${groupKey ? ` (${groupKey})` : ''}`}
                onClick={() => onToggleGroup?.(bank.id, turnsOn)}
              >
                {bank.name}
              </button>
            );
          })}
        </div>
      )}

      {(showSearch || onOpenSettings) && (
        <div className="soundboard-panel__search-row">
          {showSearch ? (
            <div className="search-field__wrap soundboard-panel__search-field">
              <Search size={12} className="search-field__icon" />
              <input
                type="text"
                className="search-field__input"
                placeholder="Search sounds…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  // stopPropagation is load-bearing: without it Escape reaches the
                  // window-level listeners and drops out of fill-screen instead of
                  // just clearing the box.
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
          ) : (
            <div className="soundboard-panel__search-field" />
          )}
          {onOpenSettings && (
            <button
              type="button"
              className="soundboard-panel__settings-btn"
              onClick={onOpenSettings}
              title="Soundboard settings"
              aria-label="Soundboard settings"
            >
              <Settings size={14} />
            </button>
          )}
        </div>
      )}

      <div className="soundboard-panel__scrollable">
        {sections.length === 0 && (
          <div className="soundboard-panel__empty">
            {query.trim() ? 'No sounds match that search.' : 'No sounds yet. Add some in Settings.'}
          </div>
        )}

        {sections.map((section) => {
          const { hideKey } = section;
          const collapsed = hideKey !== undefined && hiddenSections.includes(hideKey);
          // Search Results mixes owners, so it falls through to the panel-wide
          // flags — the per-tile expressions below still scope themselves.
          const peerScoped = section.tiles.every((tile) => tile.peerOwned);
          const dropIcons = sectionDropsIcons(
            section,
            labelsEnabled && (peerLabelsEnabled || !peerScoped),
            keybindDisplay,
          );
          // Search Results is the one section nobody owns, so it is the one
          // header that doesn't fold — the whole row is the control otherwise,
          // as in the sidebar's ROOMS/USERS headers.
          // Per SECTION rather than per tile: a spinner on each of 25 tiles is 25
          // animated layers over live video, and the section header is already the
          // per-owner surface. Counts only what is actually in flight, so a peer
          // whose clips this device has declined reads as done, not as stuck.
          const syncing = section.tiles.reduce(
            (n, tile) => (!tile.available && pendingHashes?.has(tile.clipId) ? n + 1 : n),
            0,
          );
          // Peer sections only: hideKey is a stable userId there, and 'presets'
          // and 'own' are not people to mute.
          const muteKey = hideKey !== undefined && hideKey !== 'presets' && hideKey !== 'own' ? hideKey : undefined;
          const muted = muteKey !== undefined && mutedUsers.includes(muteKey);
          const foldProps: React.HTMLAttributes<HTMLDivElement> =
            hideKey === undefined
              ? {}
              : {
                  onClick: () => toggleSection(hideKey),
                  role: 'button',
                  tabIndex: 0,
                  title: `${collapsed ? 'Show' : 'Hide'} ${section.label}`,
                };
          return (
            <div key={section.key}>
              <div
                className={`soundboard-panel__section-head${collapsed ? ' soundboard-panel__section-head--collapsed' : ''}`}
                style={section.accent ? ({ '--sb-section-accent': section.accent } as React.CSSProperties) : undefined}
                {...foldProps}
              >
                <span className="soundboard-panel__section-label">{section.label}</span>
                {syncing > 0 && (
                  <span className="soundboard-panel__section-count" title={`${syncing} of ${section.tiles.length} still arriving`}>
                    {section.tiles.length - syncing}/{section.tiles.length}
                  </span>
                )}
                {muteKey !== undefined && (
                  <button
                    type="button"
                    className={`soundboard-panel__section-mute${muted ? ' soundboard-panel__section-mute--on' : ''}`}
                    // The whole row is a role=button that folds the section, so
                    // without this a mute would collapse what it just muted.
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleMute(muteKey);
                    }}
                    title={muted ? `Unmute ${section.label}'s sounds` : `Mute ${section.label}'s sounds`}
                    aria-pressed={muted}
                  >
                    <Music size={13} />
                  </button>
                )}
                {hideKey !== undefined && (
                  <ChevronDown
                    size={14}
                    className={`soundboard-panel__section-chevron${collapsed ? ' soundboard-panel__section-chevron--collapsed' : ''}`}
                  />
                )}
              </div>
              {section.tiles.length > 0 && !collapsed && (
                <div className={`soundboard-panel__grid${dropIcons ? ' soundboard-panel__grid--no-icons' : ''}`}>
                  {section.tiles.map((tile) => (
                    <SoundboardTileButton
                      key={`${section.key}:${tile.ref}`}
                      tile={tile}
                      pending={pendingHashes?.has(tile.clipId) ?? false}
                      iconsEnabled={!dropIcons && iconsEnabled && (peerIconsEnabled || !tile.peerOwned)}
                      labelsEnabled={labelsEnabled && (peerLabelsEnabled || !tile.peerOwned)}
                      keybindDisplay={keybindDisplay}
                      cooldown={boardResting || (restUntil[tile.ref] ?? 0) > renderedAt}
                      onTrigger={onTrigger}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
