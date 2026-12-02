// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SpaceInfo } from '@chickadee/shared';
import type { SeenPeer } from '../lib/peerBoxes';
import { subscribeOutbox, type OutboxMessage } from '../lib/outbox';
import { resetPresence, writePresence } from '../lib/presence';
import { readSetting, store, writeSettings } from '../lib/settings';
import { SpaceSettingsModal } from './SpaceSettingsModal';

afterEach(cleanup);

const space: SpaceInfo = {
  id: 'space-1',
  name: 'Test Space',
  ownerId: store.getUserId(),
  rooms: [],
};

const sent: OutboxMessage[] = [];
let stop: () => void;

const seed = (patch: Partial<SpaceInfo> = {}): void =>
  writeSettings({ spaces: [{ ...space, ...patch }], activeSpaceId: space.id });
const connect = (): void => act(() => writePresence((s) => ({ ...s, status: 'connected' })));
const mount = (onClose = vi.fn()) => {
  render(<SpaceSettingsModal spaceId={space.id} onClose={onClose} />);
  return { onClose };
};

beforeEach(() => {
  resetPresence();
  sent.length = 0;
  stop = subscribeOutbox((m) => sent.push(m));
  seed();
});
afterEach(() => stop());

describe('SpaceSettingsModal: Sidebar Delete/Leave action', () => {
  it('deletes for the owner only once DELETE is typed in the dialog', () => {
    const { onClose } = mount();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Space' }));
    const field = screen.getByLabelText('Type DELETE to confirm');
    const [, confirmBtn] = screen.getAllByRole('button', { name: 'Delete Space' });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(field, { target: { value: 'delete' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
    expect(readSetting('spaces')).toHaveLength(1);

    fireEvent.change(field, { target: { value: 'DELETE' } });
    fireEvent.click(confirmBtn);
    expect(readSetting('spaces')).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });

  it('Escape closes the delete dialog but not Space Settings', () => {
    const { onClose } = mount();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Space' }));
    fireEvent.keyDown(screen.getByLabelText('Type DELETE to confirm'), { key: 'Escape' });
    expect(screen.queryByLabelText('Type DELETE to confirm')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(readSetting('spaces')).toHaveLength(1);
  });

  it('renders Leave Space in sidebar for non-owner and arms before leaving', () => {
    seed({ ownerId: 'other-user' });
    const { onClose } = mount();

    const leaveBtn = screen.getByRole('button', { name: 'Leave Space' });
    expect(leaveBtn).toBeDefined();

    // First click arms the button
    fireEvent.click(leaveBtn);
    expect(readSetting('spaces')).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();

    const confirmBtn = screen.getByRole('button', { name: 'Confirm leave?' });
    expect(confirmBtn).toBeDefined();

    // Second click confirms leave and closes modal
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600);
    fireEvent.click(confirmBtn);
    later.mockRestore();
    expect(readSetting('spaces')).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });
});

describe('SpaceSettingsModal: opening tab', () => {
  it('opens on the tab it is given', () => {
    render(<SpaceSettingsModal spaceId={space.id} initialTab="connection" onClose={vi.fn()} />);
    expect(screen.getByText('Where it lives')).toBeTruthy();
  });
});

describe('SpaceSettingsModal: text fields', () => {
  it('shows a rename that lands while open, and saves a join secret alone', () => {
    seed({ customSignalingUrl: 'wss://own.example' });
    mount();
    act(() => writeSettings({ spaces: [{ ...space, customSignalingUrl: 'wss://own.example', name: 'Renamed' }] }));
    expect((screen.getByLabelText('Space name') as HTMLInputElement).value).toBe('Renamed');

    fireEvent.click(screen.getByRole('button', { name: 'Connection' }));
    const secret = screen.getByLabelText('Join secret');
    fireEvent.change(secret, { target: { value: 'hunter2' } });
    fireEvent.blur(secret);
    expect(readSetting('spaces')[0]).toMatchObject({ name: 'Renamed', joinSecret: 'hunter2' });
    expect(sent).toEqual([]);
  });

  it('refuses a signaling URL under its message without editing', () => {
    seed({ customSignalingUrl: 'wss://own.example' });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Connection' }));
    const url = screen.getByLabelText('Signaling server URL');
    fireEvent.change(url, { target: { value: 'http://nope' } });
    fireEvent.blur(url);
    expect(screen.getByText(/wss:\/\/example\.com/)).toBeTruthy();
    expect(readSetting('spaces')[0]).toMatchObject({ customSignalingUrl: 'wss://own.example' });
  });
});

describe('SpaceSettingsModal: Claim ownership', () => {
  beforeEach(() => seed({ ownerId: null }));

  it('claims an unowned Space while connected to it', () => {
    connect();
    mount();

    fireEvent.click(screen.getByRole('button', { name: 'Claim ownership' }));
    expect(sent).toEqual([{ type: 'claim-ownership' }]);
  });

  it('asks to connect first rather than offering a claim that cannot be sent', () => {
    mount();

    expect(screen.queryByRole('button', { name: 'Claim ownership' })).toBeNull();
    expect(screen.getByText('This Space has no owner yet. Connect to it to claim ownership.')).toBeDefined();
  });
});

describe('SpaceSettingsModal: Transfer ownership list', () => {
  it('lists a live member whose name opened and leaves out one whose name has not', () => {
    const peer = (userId: string, displayName: string, opened: object) => ({ id: `s-${userId}`, userId, displayName, opened }) as unknown as SeenPeer;
    connect();
    act(() =>
      writePresence((s) => ({
        ...s,
        spacePresence: [
          { peer: peer('u-ada', 'Ada', { name: true }), roomId: null },
          { peer: peer('u-someone', 'Someone', {}), roomId: null },
        ],
      })),
    );
    mount();

    fireEvent.click(screen.getByRole('button', { name: 'Moderation' }));
    fireEvent.click(screen.getByText('Transfer ownership to…'));
    expect(screen.queryByText('Ada')).not.toBeNull();
    expect(screen.queryByText('Someone')).toBeNull();
  });
});
