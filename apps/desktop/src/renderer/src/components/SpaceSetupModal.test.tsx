// @vitest-environment jsdom
import type { BridgeStub } from '../lib/bridgeStub';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { SpaceSetupModal } from './SpaceSetupModal';
import { HOW_IT_WORKS } from './HowItWorks';
import { resetCommunityServers } from '../lib/communityServers';

const { addSpace, writeSetting } = vi.hoisted(() => ({ addSpace: vi.fn(), writeSetting: vi.fn() }));
vi.mock('../lib/spaces', () => ({ addSpace, WHERE_LABEL: { here: 'This PC', community: 'Community', custom: 'Custom', none: 'No server' } }));

const servers = vi.hoisted(() => [{ name: 'Alpha', url: 'wss://alpha.example', backups: ['wss://alpha-b.example'] }]);
const communityServers = vi.hoisted(() => vi.fn());

beforeEach(() => {
  communityServers.mockReset().mockResolvedValue(servers);
  resetCommunityServers();
  window.chickadee = { communityListHost: 'list.example', communityServers } satisfies BridgeStub as unknown as typeof window.chickadee;
});
vi.mock('../lib/settings', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/settings')>()), writeSetting }));

describe('SpaceSetupModal', () => {
  afterEach(() => {
    cleanup();
    addSpace.mockReset();
    writeSetting.mockReset();
  });

  function clickNext(): void {
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  }

  it('walks name, how-it-works, then Create/Join and back', () => {
    render(<SpaceSetupModal needsName />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Birby'), { target: { value: 'Birby' } });
    clickNext();
    for (const { title } of HOW_IT_WORKS) expect(screen.getByText(title)).toBeDefined();
    expect(screen.getByText(/Hi, Birby\./)).toBeDefined();

    clickNext();
    expect(screen.getAllByRole('button', { name: 'Join Space' }).length).toBe(2);
    for (const { title } of HOW_IT_WORKS) expect(screen.queryByText(title)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    for (const { title } of HOW_IT_WORKS) expect(screen.getByText(title)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByPlaceholderText('e.g. Birby')).toBeDefined();
  });

  it('cards open independently', () => {
    render(<SpaceSetupModal needsName />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Birby'), { target: { value: 'Birby' } });
    clickNext();
    const a = screen.getByText(HOW_IT_WORKS[0].title).closest('button')!;
    const b = screen.getByText(HOW_IT_WORKS[1].title).closest('button')!;
    fireEvent.click(a);
    expect(a.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(HOW_IT_WORKS[0].detail)).toBeDefined();
    fireEvent.click(b);
    expect(a.getAttribute('aria-expanded')).toBe('true');
    expect(b.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(a);
    expect(a.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(HOW_IT_WORKS[0].detail)).toBeNull();
  });

  it('opens straight on Create/Join without needsName', () => {
    const { container } = render(<SpaceSetupModal onClose={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: 'Join Space' }).length).toBe(2);
    for (const { title } of HOW_IT_WORKS) expect(screen.queryByText(title)).toBeNull();
    expect(container.querySelector('.welcome__steps')).toBeNull();
  });

  it('refuses a Space pinned to an https:// address', async () => {
    addSpace.mockResolvedValue({ ok: true });
    render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Midnight Lounge'), { target: { value: 'Private' } });
    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    fireEvent.change(screen.getByPlaceholderText('e.g. wss://chickadee.example.com'), { target: { value: 'https://chickadee.example.com' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Create Space' }).at(-1)!);
    await screen.findByText(/Enter a WebSocket address/);
    expect(addSpace).not.toHaveBeenCalled();
  });

  // The server keeps Spaces in memory, so after a restart a good code is unknown until a member reconnects.
  it('says a Space the server does not know may only be waiting for a member', async () => {
    addSpace.mockResolvedValue({ ok: false, reason: 'not-found' });
    render(<SpaceSetupModal onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('Paste the invite code a friend sent you'), { target: { value: 'abcdefghijklmnop' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Join Space' }).at(-1)!);

    await screen.findByText('Nobody from this Space has been online lately, or the code has a typo. Ask a member to open Chickadee, then try again.');
  });

  describe('filling in a code', () => {
    const KEY = 'A'.repeat(43);
    const field = (): HTMLInputElement => screen.getByPlaceholderText('Paste the invite code a friend sent you');
    const clipboard = (text: string): void => {
      window.chickadee = { ...window.chickadee, readClipboard: vi.fn().mockResolvedValue(text) } satisfies BridgeStub as unknown as typeof window.chickadee;
    };

    it('takes a full code from the end of a copied invite message as Join opens', async () => {
      clipboard(`Join “Den” on Chickadee Chat (Windows): https://chickadeechat.github.io/\nInvite code: space-1#${KEY}`);
      render(<SpaceSetupModal onClose={vi.fn()} />);
      await waitFor(() => expect(field().value).toBe(`space-1#${KEY}`));
    });

    it('leaves the field empty for copied text that is not a full code, and never overwrites what was typed', async () => {
      clipboard('space-1');
      render(<SpaceSetupModal onClose={vi.fn()} />);
      await act(async () => {});
      expect(field().value).toBe('');
      cleanup();
      clipboard(`space-1#${KEY}`);
      render(<SpaceSetupModal onClose={vi.fn()} />);
      fireEvent.change(field(), { target: { value: 'typed' } });
      await act(async () => {});
      expect(field().value).toBe('typed');
    });

    it("opens on Join with an invite link's code, and takes a later link's while open", () => {
      const { rerender } = render(<SpaceSetupModal initialAction="create" initialCode={`space-1#${KEY}`} onClose={vi.fn()} />);
      expect(field().value).toBe(`space-1#${KEY}`);
      rerender(<SpaceSetupModal initialAction="create" initialCode={`space-2#${KEY}`} onClose={vi.fn()} />);
      expect(field().value).toBe(`space-2#${KEY}`);
    });

    it('closes once onboarding adds the Space, though onboarding offers no way to dismiss it', async () => {
      addSpace.mockResolvedValue({ ok: true });
      const onClose = vi.fn();
      render(<SpaceSetupModal needsName initialCode={`space-1#${KEY}`} onClose={onClose} />);
      expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
      fireEvent.change(screen.getByPlaceholderText('e.g. Birby'), { target: { value: 'Birby' } });
      clickNext();
      clickNext();
      fireEvent.click(screen.getAllByRole('button', { name: 'Join Space' }).at(-1)!);
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });
  });

  describe('where the Space lives', () => {
    const fill = (): void => void fireEvent.change(screen.getByPlaceholderText('e.g. Midnight Lounge'), { target: { value: 'Den' } });
    const create = (): void => void fireEvent.click(screen.getAllByRole('button', { name: 'Create Space' }).at(-1)!);

    it('hosts on this PC by default', async () => {
      addSpace.mockResolvedValue({ ok: true });
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      expect(screen.getByText('Friends can join while Chickadee is running here.')).toBeDefined();
      fill();
      create();
      await waitFor(() => expect(addSpace).toHaveBeenCalledWith(expect.objectContaining({ action: 'create', server: 'here' })));
    });

    it('pins the community server picked, with its backups, and needs one first', async () => {
      addSpace.mockResolvedValue({ ok: true });
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Community' }));
      fill();
      const submit = screen.getAllByRole('button', { name: 'Create Space' }).at(-1) as HTMLButtonElement;
      fireEvent.click(await screen.findByRole('button', { name: 'Pick a server' }));
      expect(submit.disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: /Alpha/ }));
      expect(submit.disabled).toBe(false);
      create();
      await waitFor(() =>
        expect(addSpace).toHaveBeenCalledWith(
          expect.objectContaining({ server: 'wss://alpha.example', backups: ['wss://alpha-b.example'] }),
        ),
      );
    });

    it('offers a retry when the list failed to load', async () => {
      communityServers.mockResolvedValueOnce(null);
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Community' }));
      await screen.findByText("Couldn't load the list");
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(communityServers).toHaveBeenCalledTimes(2);
      expect(await screen.findByRole('button', { name: 'Pick a server' })).toBeDefined();
    });

    it('hides Community when the build has no list', () => {
      window.chickadee = { ...window.chickadee, communityListHost: '' } satisfies BridgeStub as unknown as typeof window.chickadee;
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      expect(screen.queryByRole('button', { name: 'Community' })).toBeNull();
    });

    it('offers Advanced only when joining: Create picks a server through Custom', () => {
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      expect(screen.queryByText(/Advanced Connection Settings/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Join Space' }));
      expect(screen.getByText(/Advanced Connection Settings/)).toBeDefined();
    });

    it('sends the server and secret entered under Custom, and needs an address first', async () => {
      addSpace.mockResolvedValue({ ok: true });
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      fill();
      fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
      const submit = screen.getAllByRole('button', { name: 'Create Space' }).at(-1) as HTMLButtonElement;
      expect(submit.disabled).toBe(true);
      fireEvent.change(screen.getByPlaceholderText('e.g. wss://chickadee.example.com'), { target: { value: 'wss://mine.example.com' } });
      fireEvent.change(screen.getByPlaceholderText('Leave blank for public servers'), { target: { value: 's3cret' } });
      create();
      await waitFor(() =>
        expect(addSpace).toHaveBeenCalledWith(
          expect.objectContaining({ server: 'wss://mine.example.com', joinSecret: 's3cret' }),
        ),
      );
    });

    it('drops a server typed under Join when creating on this PC', async () => {
      addSpace.mockResolvedValue({ ok: true });
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Join Space' }));
      fireEvent.click(screen.getByText(/Advanced Connection Settings/));
      fireEvent.change(screen.getByPlaceholderText('e.g. wss://chickadee.example.com'), { target: { value: 'wss://mine.example.com' } });
      fireEvent.click(screen.getByRole('button', { name: 'Create Space' }));
      fill();
      create();
      await waitFor(() =>
        expect(addSpace).toHaveBeenCalledWith(expect.objectContaining({ server: 'here', backups: undefined, joinSecret: undefined })),
      );
    });

    it('offers This PC and Custom in a build with no community list, and still hosts', async () => {
      const config = window.chickadee;
      window.chickadee = { ...config, communityListHost: '' } satisfies BridgeStub as unknown as typeof window.chickadee;
      try {
        addSpace.mockResolvedValue({ ok: true });
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        expect(screen.getByRole('button', { name: 'This PC' })).toBeDefined();
        expect(screen.getByRole('button', { name: 'Custom' })).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Community' })).toBeNull();
        expect(screen.getByText('Friends can join while Chickadee is running here.')).toBeDefined();
        fill();
        create();
        await waitFor(() => expect(addSpace).toHaveBeenCalledWith(expect.objectContaining({ server: 'here' })));
      } finally {
        window.chickadee = config;
      }
    });

    describe('router check', () => {
      type Reach = 'internet' | 'lan' | 'unmapped' | 'off';
      const UNMAPPED = "Your router won't open a port for this PC, so only people on your network could join a Space hosted here.";
      let settle: (reach: Reach) => void;
      beforeEach(() => {
        window.chickadee = {
          communityListHost: 'list.example',
          communityServers,
          localSignaling: { probe: () => new Promise<Reach>((resolve) => (settle = resolve)) },
        } satisfies BridgeStub as unknown as typeof window.chickadee;
      });
      const answer = async (reach: Reach): Promise<void> => void (await act(async () => settle(reach)));
      const active = (name: string): boolean => screen.getByRole('button', { name }).classList.contains('seg-btn--active');

      it('says it is checking while the probe is pending', () => {
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        expect(screen.getByText('Checking your router…')).toBeDefined();
      });

      it('preselects the Community tab, with no entry picked, when the router will not open a port', async () => {
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        await answer('unmapped');
        expect(active('Community')).toBe(true);
        fill();
        expect(await screen.findByRole('button', { name: 'Pick a server' })).toBeDefined();
        expect((screen.getAllByRole('button', { name: 'Create Space' }).at(-1) as HTMLButtonElement).disabled).toBe(true);
        expect(addSpace).not.toHaveBeenCalled();
      });

      it('shows the unmapped hint when switching back to this PC', async () => {
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        await answer('unmapped');
        fireEvent.click(screen.getByRole('button', { name: 'This PC' }));
        expect(screen.getByText(UNMAPPED)).toBeDefined();
      });

      it('keeps this PC and the usual hint when the router opens ports', async () => {
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        await answer('internet');
        expect(active('This PC')).toBe(true);
        expect(screen.getByText('Friends can join while Chickadee is running here.')).toBeDefined();
      });

      it('never flips a choice clicked before the answer', async () => {
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'This PC' }));
        await answer('unmapped');
        expect(active('This PC')).toBe(true);
        expect(screen.getByText(UNMAPPED)).toBeDefined();
      });

      it('with no community list, shows the hint and stays hosted', async () => {
        window.chickadee = { ...window.chickadee, communityListHost: '' } satisfies BridgeStub as unknown as typeof window.chickadee;
        addSpace.mockResolvedValue({ ok: true });
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        await answer('unmapped');
        expect(screen.getByText(UNMAPPED)).toBeDefined();
        fill();
        create();
        await waitFor(() => expect(addSpace).toHaveBeenCalledWith(expect.objectContaining({ server: 'here' })));
      });

      it.each([
        ['lan', 'Another router sits in front of yours, so only people on your network could join a Space hosted here.'],
        ['off', 'Port opening is off in Settings, so only people on your network could join a Space hosted here.'],
      ] as const)('says why for %s', async (reach, text) => {
        render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
        await answer(reach);
        fireEvent.click(screen.getByRole('button', { name: 'This PC' }));
        expect(screen.getByText(text)).toBeDefined();
      });
    });

    it('says when hosting could not start', async () => {
      addSpace.mockResolvedValue({ ok: false, reason: 'host-failed' });
      render(<SpaceSetupModal initialAction="create" onClose={vi.fn()} />);
      fill();
      create();
      await screen.findByText("Couldn't start hosting on this PC.");
    });
  });

  describe('onboarding', () => {
    async function submitCreate(): Promise<void> {
      render(<SpaceSetupModal needsName initialAction="create" />);
      fireEvent.change(screen.getByPlaceholderText('e.g. Birby'), { target: { value: ' Birby ' } });
      clickNext();
      clickNext();
      fireEvent.change(screen.getByPlaceholderText('e.g. Midnight Lounge'), { target: { value: 'Den' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'Create Space' }).at(-1)!);
      await waitFor(() => expect(addSpace).toHaveBeenCalled());
    }

    it('commits the display name once the Space is added', async () => {
      addSpace.mockResolvedValue({ ok: true });
      await submitCreate();
      expect(addSpace).toHaveBeenCalledWith({ action: 'create', name: 'Den', server: 'here', backups: undefined, joinSecret: undefined, bannerDataUrl: undefined });
      await waitFor(() => expect(writeSetting).toHaveBeenCalledWith('displayName', 'Birby'));
    });

    it('offers where the Space lives in onboarding too', async () => {
      addSpace.mockResolvedValue({ ok: true });
      render(<SpaceSetupModal needsName initialAction="create" />);
      fireEvent.change(screen.getByPlaceholderText('e.g. Birby'), { target: { value: 'Birby' } });
      clickNext();
      clickNext();
      expect(screen.getByRole('button', { name: 'This PC' })).toBeDefined();
    });

    it('leaves the display name unwritten when the add fails', async () => {
      addSpace.mockResolvedValue({ ok: false, reason: 'unreachable' });
      await submitCreate();
      await screen.findByText(/Couldn't reach the signaling server/);
      expect(writeSetting).not.toHaveBeenCalled();
    });
  });
});
