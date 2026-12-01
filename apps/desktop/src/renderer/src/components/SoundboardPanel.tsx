import { useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDown, Plus, Settings } from 'lucide-react';
import { groupShareState } from '@chickadee/shared';
import { useSoundboardLibrary, useSoundboardLibraryStatus } from '../hooks/useSoundboardLibrary';
import { useSoundboardBindings } from '../hooks/useSoundboardBindings';
import { usePositionColors, useSoundboardTileSlots } from '../hooks/useSoundboardTileSlots';
import type { Soundboard } from '../hooks/useSoundboard';
import { PRESET_CLIPS } from '../lib/soundboardAssets';
import { addDroppedFiles, addFiles, groupToggleTurnsOn, panelAddTarget, toggleGroup } from '../lib/soundboardLibrary';
import {
  buildSoundboardSections,
  collectPeerGroups,
  filterSoundboardSections,
  samePeerGroupInputs,
} from '../lib/soundboardSections';
import { usePresence } from '../hooks/usePresence';
import { positionKeysByHash } from '../lib/soundboardPositions';
import { sectionGrid, tileFace, type TileDisplay } from '../lib/soundboardTileFace';
import { STOP_REST } from '../lib/soundboardTriggers';
import { SoundboardTileButton } from './soundboard/SoundboardTileButton';
import { SoundboardBar } from './soundboard/SoundboardBar';
import { SidePanel } from './SidePanel';
import { PanelHead } from './PanelHead';
import { ContextMenu, contextMenuAnchor } from './ContextMenu';
import { openModal } from '../lib/modals';
import { groupRow } from './settings/SoundboardGroupRow';
import { PanelSearch } from './PanelSearch';
import { BeamedNote, BeamedNoteOff } from './featureIcons';
import { useSetting } from '../hooks/useSetting';
import { useWheelScrollX } from '../hooks/useWheelScrollX';
import { useSoundboardRests } from '../hooks/useSoundboardRests';
import { toggleMutedUser } from '../lib/personLists';

interface SoundboardPanelProps {
  soundboard: Pick<Soundboard, 'availability' | 'triggerClip' | 'subscribeRests' | 'block' | 'stopAll'>;
  /** The local user's identity colour: tints their section heading and outlines their tiles. Peers' come off their presence entry. */
  selfAccent: string;
  embedded?: boolean;
  onStartDrag?: (e: React.PointerEvent) => void;
}

/**
 * The Soundboard side panel: presets (bundled, no sync needed) and then one
 * section per PERSON (you first, then each peer) headed by their name in
 * their identity colour, holding every clip they currently share (dimmed until
 * this device has synced their bytes).
 *
 * Structurally a sibling of ChatPanel: same shell, same resize handle, same
 * `.panel-region` slot, which is what makes it work unchanged in the compact
 * dock, where a floating popover had nothing to anchor to.
 *
 * The content model is built by lib/soundboardSections.ts rather than inline:
 * search is then a filter over that model instead of a fourth copy of the tile
 * JSX. The own and peer sections are gated by `customEnabled`, independent of
 * `presetsEnabled`.
 */
export function SoundboardPanel({
  soundboard,
  selfAccent,
  embedded = false,
  onStartDrag,
}: SoundboardPanelProps): React.JSX.Element {
  const { availability, triggerClip, subscribeRests, block, stopAll } = soundboard;
  const [presetsEnabled] = useSetting('soundboardPresetsEnabled');
  // Custom clips specifically: off hides both "My Sounds" and peers' clips; presets are unaffected.
  const [customEnabled] = useSetting('soundboardCustomEnabled');
  const [peerSoundsEnabled] = useSetting('soundboardShowPeerSounds');
  const [peerColorsEnabled] = useSetting('soundboardShowPeerColors');
  const [peerIconsEnabled] = useSetting('soundboardShowPeerIcons');
  const [peerLabelsEnabled] = useSetting('soundboardShowPeerLabels');
  const { icons: iconsEnabled, labels: labelsEnabled } = useSoundboardTileSlots();
  const [keybindDisplay] = useSetting('soundboardKeybindDisplay');
  const display: TileDisplay = {
    icons: iconsEnabled,
    labels: labelsEnabled,
    keybindDisplay,
    peerIcons: peerIconsEnabled,
    peerLabels: peerLabelsEnabled,
  };
  const { hotkeys, groupHotkeys } = useSoundboardBindings();
  const ownPositionColors = usePositionColors();
  // Heads your own section, exactly as a peer's name heads theirs.
  const [selfName] = useSetting('displayName');
  // Only the ACTIVE clips become tiles, but the bank chips read the whole
  // library: which groups hold anything is something the active set cannot say.
  const { active: ownClips, clips: allOwnClips, groups: ownGroups } = useSoundboardLibrary();
  const { adding } = useSoundboardLibraryStatus();
  const [chipMenu, setChipMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const peers = usePresence((s) => s.peers, samePeerGroupInputs);
  const peerGroups = useMemo(() => collectPeerGroups(peers), [peers]);
  // ownClips IS the positional list (the same array the bindings index into),
  // so this is the whole translation from positions to tiles.
  const ownKeybinds = useMemo(() => positionKeysByHash(ownClips, hotkeys), [ownClips, hotkeys]);
  // Re-renders the panel on every sync step; the tiles themselves don't depend on it.
  useSyncExternalStore(availability.subscribe, availability.version);
  // Read here rather than passed down: collapsing a section persists and does
  // nothing else, so App has no part in it.
  const [hiddenSections, setHiddenSections] = useSetting('soundboardHiddenSections');
  const resting = useSoundboardRests(subscribeRests);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  // Read here rather than passed down, exactly like hiddenSections above.
  const [mutedUsers] = useSetting('soundboardMutedUsers');
  const [dropActive, setDropActive] = useState(false);
  // dragenter/dragleave fire per child element; the depth turns them into one pair.
  const dragDepth = useRef(0);
  const acceptsDrop = (e: React.DragEvent): boolean => customEnabled && !adding && e.dataTransfer.types.includes('Files');

  function closeSearch(): void {
    setSearchOpen(false);
    setQuery('');
  }

  function toggleSection(hideKey: string): void {
    setHiddenSections(
      hiddenSections.includes(hideKey) ? hiddenSections.filter((k) => k !== hideKey) : [...hiddenSections, hideKey],
    );
  }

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
      }),
    [presetsEnabled, customEnabled, peerSoundsEnabled, peerColorsEnabled, selfName, selfAccent, ownClips, ownGroups, ownKeybinds, ownPositionColors, peerGroups],
  );
  const sections = useMemo(() => filterSoundboardSections(allSections, query), [allSections, query]);

  // Only groups holding something: an empty one has nothing to switch on.
  // Below two there is nothing to arrange, so the row is hidden entirely rather
  // than shown with one inert chip. State comes from the same groupShareState
  // the sounds manager reads, so the two controls can never disagree about what
  // a group is.
  const banks = useMemo(
    () =>
      ownGroups
        .map((cat) => ({ ...cat, state: groupShareState(allOwnClips, cat.id) }))
        .filter((cat) => cat.state !== 'empty'),
    [ownGroups, allOwnClips],
  );
  const showBanks = customEnabled && banks.length > 1;

  const banksRef = useWheelScrollX();

  // One clock read for the whole render, so every tile agrees about `now`.
  const renderedAt = Date.now();

  return (
    <SidePanel
      panel="soundboard"
      embedded={embedded}
      className={`soundboard-panel bento-tile${dropActive ? ' soundboard-panel--drop' : ''}`}
      onDragEnter={(e) => {
        if (!acceptsDrop(e)) return;
        dragDepth.current += 1;
        setDropActive(true);
      }}
      onDragOver={(e) => {
        if (!acceptsDrop(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDropActive(false);
      }}
      onDrop={(e) => {
        dragDepth.current = 0;
        setDropActive(false);
        if (!acceptsDrop(e)) return;
        e.preventDefault();
        addDroppedFiles(e.dataTransfer.files, panelAddTarget(), true);
      }}
    >
      <PanelHead
        panel="soundboard"
        onStartDrag={onStartDrag}
        onOpenSearch={() => setSearchOpen(true)}
        onCloseSearch={closeSearch}
        actions={
          customEnabled && (
            <button type="button" className="icon-btn icon-btn--32" title="Add sound…" aria-label="Add sound…" disabled={adding} onClick={() => addFiles(panelAddTarget(), true)}>
              <Plus size={16} />
            </button>
          )
        }
        search={
          searchOpen ? (
            <PanelSearch
              placeholder="Search sounds…"
              query={query}
              onChangeQuery={setQuery}
              onClose={closeSearch}
            />
          ) : null
        }
      >
        {showBanks && (
          <div className="soundboard-panel__banks-wrap scroll-host">
            <div ref={banksRef} className="soundboard-panel__banks" role="group" aria-label="Sound banks">
              {banks.map((bank) => {
                const turnsOn = groupToggleTurnsOn(bank.state);
                const groupKey = groupHotkeys[bank.id];
                return (
                  <button
                    key={bank.id}
                    type="button"
                    className={`seg-btn soundboard-panel__bank${bank.state === 'none' ? '' : ` seg-btn--soundboard-${bank.state === 'all' ? 'active' : 'partial'}`}`}
                    aria-pressed={!turnsOn}
                    title={`${turnsOn ? 'Activate' : 'Deactivate'} "${bank.name}"${groupKey ? ` (${groupKey})` : ''}`}
                    onClick={() => toggleGroup(bank.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setChipMenu({ id: bank.id, ...contextMenuAnchor(e) });
                    }}
                  >
                    {bank.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </PanelHead>
      {chipMenu && (
        <ContextMenu x={chipMenu.x} y={chipMenu.y} onClose={() => setChipMenu(null)}>
          <button
            className="menu-item"
            disabled={adding}
            onClick={() => {
              addFiles(chipMenu.id, true);
              setChipMenu(null);
            }}
          >
            <Plus size={14} />
            Add sound…
          </button>
          <button
            className="menu-item"
            onClick={() => {
              openModal({ kind: 'settings', tab: 'soundboard', row: groupRow(chipMenu.id) });
              setChipMenu(null);
            }}
          >
            <Settings size={14} />
            Edit in Settings…
          </button>
        </ContextMenu>
      )}

      {block !== null && (
        <div className="soundboard-panel__notice" role="status">
          {block === 'room-off'
            ? 'The soundboard is switched off for this room.'
            : 'A moderator has muted your soundboard in this room.'}
        </div>
      )}

      <div className="scroll-host scroll-host--fill">
        <div className="soundboard-panel__scrollable">
          {sections.length === 0 && (
            <div className="soundboard-panel__empty">
              {query.trim() ? 'No sounds match that search.' : 'No sounds yet. Add some in Settings.'}
            </div>
          )}

          {sections.map((section) => {
            const { hideKey } = section;
            const collapsed = hideKey !== undefined && hiddenSections.includes(hideKey);
            const grid = sectionGrid(section, display);
            // Search Results is the one section nobody owns, so it is the one
            // header that doesn't fold: the whole row is the control otherwise,
            // as in the sidebar's ROOMS/USERS headers.
            // Per SECTION rather than per tile: a spinner on each of 25 tiles is 25
            // animated layers over live video, and the section header is already the
            // per-owner surface. Counts only what is actually in flight, so a peer
            // whose clips this device has declined reads as done, not as stuck.
            const syncing = section.tiles.reduce((n, tile) => (tile.peerOwned && availability.of(tile.clipId) === 'syncing' ? n + 1 : n), 0);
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
                  <span className="section-label soundboard-panel__section-label">{section.label}</span>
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
                        toggleMutedUser('soundboardMutedUsers', muteKey);
                      }}
                      title={muted ? `Unmute ${section.label}'s sounds` : `Mute ${section.label}'s sounds`}
                      aria-pressed={muted}
                    >
                      {muted ? <BeamedNoteOff size={13} /> : <BeamedNote size={13} />}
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
                  <div className={`soundboard-panel__grid soundboard-panel__grid--${grid}`}>
                    {section.tiles.map((tile) => {
                      const face = tileFace(tile, grid, display);
                      return (
                        <SoundboardTileButton
                          key={`${section.key}:${tile.ref}`}
                          tile={tile}
                          iconSlot={face.icon}
                          labelSlot={face.label}
                          availability={tile.peerOwned ? availability.of(tile.clipId) : 'ready'}
                          cooldown={resting(tile.ref, renderedAt)}
                          onTrigger={triggerClip}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <SoundboardBar
        onStop={stopAll}
        stopRefusal={
          block === 'room-off'
            ? 'The soundboard is switched off for this room.'
            : resting(STOP_REST, renderedAt)
              ? 'Stop is resting for a moment.'
              : null
        }
      />
    </SidePanel>
  );
}
