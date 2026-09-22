// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import type { Peer, SoundboardLibrary, SoundboardLibraryClip } from '@chickadee/shared';
import { subscribeSoundboardLibrary } from '../lib/soundboardLibrary';
import { SoundboardPanel } from './SoundboardPanel';

describe('SoundboardPanel', () => {
  // The panel reads the library mirror, which connects once per file: this
  // captures its push so each test can hand it the library it needs.
  let pushLibrary: (library: SoundboardLibrary) => void = () => {};
  /** What the cache probe answers for every peer clip. */
  let cached = false;
  let clearSynced: () => void = () => {};

  beforeAll(() => {
    window.chickadee = {
      soundboard: {
        listLibrary: () => Promise.resolve({ clips: [], groups: [] }),
        onLibraryChanged: (receive: (library: SoundboardLibrary) => void) => {
          pushLibrary = receive;
          return () => {};
        },
        cache: { hasMany: (hashes: string[]) => Promise.resolve(hashes.map(() => cached)), onAdded: () => () => {} },
        storage: {
          onCleared: (listener: () => void) => {
            clearSynced = listener;
            return () => {};
          },
        },
      },
    } as unknown as typeof window.chickadee;
    subscribeSoundboardLibrary(() => {});
  });

  afterEach(() => {
    cleanup();
    act(() => pushLibrary({ clips: [], groups: [] }));
    cached = false;
  });

  const bob = {
    id: 'peer-1',
    userId: 'user-bob',
    displayName: 'Bob',
    accentColor: '#33ccff',
    soundboardClips: [
      { hash: 'a'.repeat(64), name: 'Bob Clip', durationMs: 1000, sizeBytes: 1024 },
    ],
  } as unknown as Peer;

  const baseProps = {
    peers: [],
    presetsEnabled: true,
    customEnabled: true,
    iconsEnabled: true,
    labelsEnabled: true,
    keybindDisplay: 'off' as const,
    hotkeys: [],
    selfName: 'Alice',
    selfAccent: '#ff6700',
    onTrigger: vi.fn(),
    subscribeRests: () => () => {},
  };

  it('renders settings cog button and calls onOpenSettings on click', () => {
    const onOpenSettings = vi.fn();
    const { container } = render(
      <SoundboardPanel {...baseProps} onOpenSettings={onOpenSettings} />,
    );

    const btn = container.querySelector<HTMLButtonElement>('.soundboard-panel__settings-btn');
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute('title')).toBe('Soundboard settings');
    expect(btn?.getAttribute('aria-label')).toBe('Soundboard settings');

    fireEvent.click(btn!);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('renders cog button alongside search input when search is shown', () => {
    // Generate clips so total > 12 to trigger showSearch (10 presets + 5 custom clips)
    const ownClips: SoundboardLibraryClip[] = Array.from({ length: 5 }, (_, i) => ({
      hash: `hash-${i}`,
      name: `Clip ${i}`,
      durationMs: 1000,
      sizeBytes: 1024,
      groupId: 'ungrouped',
      shared: true,
    }));
    act(() => pushLibrary({ clips: ownClips, groups: [{ id: 'ungrouped', name: 'Ungrouped' }] }));

    const { container } = render(<SoundboardPanel {...baseProps} onOpenSettings={vi.fn()} />);

    const searchRow = container.querySelector('.soundboard-panel__search-row');
    expect(searchRow).not.toBeNull();

    const searchInput = searchRow?.querySelector('.search-field__input');
    expect(searchInput).not.toBeNull();

    const btn = searchRow?.querySelector('.soundboard-panel__settings-btn');
    expect(btn).not.toBeNull();
  });

  it('renders section mute button for peer and toggles muted class on click', () => {
    const { container } = render(
      <SoundboardPanel
        {...baseProps}
        peers={[bob]}
      />,
    );

    const muteBtn = container.querySelector<HTMLButtonElement>('.soundboard-panel__section-mute');
    expect(muteBtn).not.toBeNull();
    expect(muteBtn?.classList.contains('soundboard-panel__section-mute--on')).toBe(false);
    expect(muteBtn?.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(muteBtn!);
    expect(muteBtn?.classList.contains('soundboard-panel__section-mute--on')).toBe(true);
    expect(muteBtn?.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(muteBtn!);
    expect(muteBtn?.classList.contains('soundboard-panel__section-mute--on')).toBe(false);
    expect(muteBtn?.getAttribute('aria-pressed')).toBe('false');
  });

  // Clearing them deletes the bytes behind a peer's tiles, which moves neither
  // the roster nor what the peer advertises.
  it('asks the cache again once the synced sounds are cleared', async () => {
    cached = true;
    const { container } = render(<SoundboardPanel {...baseProps} peers={[bob]} />);
    const unavailable = (): boolean =>
      [...container.querySelectorAll('.soundboard-panel__tile')]
        .find((tile) => tile.textContent?.includes('Bob Clip'))!
        .classList.contains('soundboard-panel__tile--unavailable');
    await act(async () => {});
    expect(unavailable()).toBe(false);

    cached = false;
    await act(async () => clearSynced());

    expect(unavailable()).toBe(true);
  });

  it('renders bank pills with active and partial state classes', () => {
    const ownClips: SoundboardLibraryClip[] = [
      { hash: 'h-1', name: 'Clip 1', durationMs: 1000, sizeBytes: 1024, groupId: 'g1', shared: true },
      { hash: 'h-2', name: 'Clip 2', durationMs: 1000, sizeBytes: 1024, groupId: 'g1', shared: false },
      { hash: 'h-3', name: 'Clip 3', durationMs: 1000, sizeBytes: 1024, groupId: 'g2', shared: true },
    ];
    act(() =>
      pushLibrary({
        clips: ownClips,
        groups: [
          { id: 'g1', name: 'Group 1' },
          { id: 'g2', name: 'Group 2' },
        ],
      }),
    );

    const { container } = render(<SoundboardPanel {...baseProps} />);
    const banks = container.querySelectorAll<HTMLButtonElement>('.soundboard-panel__bank');
    expect(banks).toHaveLength(2);

    expect(banks[0].classList.contains('seg-btn--soundboard-partial')).toBe(true);
    expect(banks[0].classList.contains('seg-btn--soundboard-active')).toBe(false);

    expect(banks[1].classList.contains('seg-btn--soundboard-active')).toBe(true);
    expect(banks[1].classList.contains('seg-btn--soundboard-partial')).toBe(false);
  });
});

