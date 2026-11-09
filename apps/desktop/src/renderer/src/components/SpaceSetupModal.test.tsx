// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { SpaceSetupModal } from './SpaceSetupModal';
import { HOW_IT_WORKS } from './HowItWorks';

const { addSpace, writeSetting } = vi.hoisted(() => ({ addSpace: vi.fn(), writeSetting: vi.fn() }));
vi.mock('../lib/spaces', () => ({ addSpace }));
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
    expect(screen.getAllByRole('button', { name: 'Create Space' }).length).toBe(2);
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
    expect(screen.getByRole('button', { name: 'Join Space' })).toBeDefined();
    for (const { title } of HOW_IT_WORKS) expect(screen.queryByText(title)).toBeNull();
    expect(container.querySelector('.welcome__steps')).toBeNull();
  });

  // resolveEndpoints reads an address it cannot use as no pin, so the Space and its join secret go to the app default.
  it('creates a Space pinned to an https:// address, which the endpoint walk ignores for the public default server', async () => {
    addSpace.mockResolvedValue({ ok: true });
    render(<SpaceSetupModal onClose={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('e.g. Midnight Lounge'), { target: { value: 'Private' } });
    fireEvent.click(screen.getByText(/Advanced Connection Settings/));
    fireEvent.change(screen.getByPlaceholderText('e.g. wss://chickadee.example.com'), { target: { value: 'https://chickadee.example.com' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Create Space' }).at(-1)!);
    await screen.findByText(/Enter a WebSocket address/);
    expect(addSpace).not.toHaveBeenCalled();
  });

  // The server keeps Spaces in memory, so after a restart a good code is unknown until a member reconnects.
  it('says a Space the server does not know may only be waiting for a member', async () => {
    addSpace.mockResolvedValue({ ok: false, reason: 'not-found' });
    render(<SpaceSetupModal onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Join Space' }));
    fireEvent.change(screen.getByPlaceholderText('Paste the invite code a friend sent you'), { target: { value: 'abcdefghijklmnop' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Join Space' }).at(-1)!);

    await screen.findByText('Nobody from this Space has been online lately, or the code has a typo. Ask a member to open Chickadee, then try again.');
  });

  describe('onboarding', () => {
    async function submitCreate(): Promise<void> {
      render(<SpaceSetupModal needsName />);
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
      expect(addSpace).toHaveBeenCalledWith({ action: 'create', name: 'Den', customSignalingUrl: undefined, joinSecret: undefined, bannerDataUrl: undefined });
      await waitFor(() => expect(writeSetting).toHaveBeenCalledWith('displayName', 'Birby'));
    });

    it('leaves the display name unwritten when the add fails', async () => {
      addSpace.mockResolvedValue({ ok: false, reason: 'unreachable' });
      await submitCreate();
      await screen.findByText(/Couldn't reach the signaling server/);
      expect(writeSetting).not.toHaveBeenCalled();
    });
  });
});
