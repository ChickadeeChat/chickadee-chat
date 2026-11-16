// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSpaceKey } from '../lib/chatCrypto';
import { readCurrentRoom, resetCurrentRoom } from '../lib/currentRoom';
import { resetPresence, writePresence } from '../lib/presence';
import { readSetting, writeSettings } from '../lib/settings';
import { RoomModal } from './RoomModal';

afterEach(cleanup);

// Live and keyed, since a room is created only where it can reach the server.
beforeEach(() => {
  resetPresence();
  writePresence((s) => ({ ...s, status: 'connected' }));
  resetCurrentRoom();
  writeSettings({
    spaces: [{ id: 's', name: 'S', spaceKey: newSpaceKey(), rooms: [{ id: 'general', label: 'General', icon: 'hash' }] }],
    activeSpaceId: 's',
  });
});

const create = (name: string): void => {
  fireEvent.change(screen.getByPlaceholderText('e.g. Raid Night'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
};
const rooms = () => readSetting('spaces')[0]!.rooms;
// The room is sent and entered once sealed; awaited so that write cannot land after this file's jsdom is gone.
const entered = (id: string) => vi.waitFor(() => expect(readCurrentRoom()).toBe(id));

describe('RoomModal', () => {
  it('creates with no limit and every feature on unless told otherwise, then closes', async () => {
    const onClose = vi.fn();
    render(<RoomModal onClose={onClose} />);

    create('Raid Night');

    const made = rooms().find((r) => r.label === 'Raid Night')!;
    expect(made.userLimit).toBeUndefined();
    expect(made.featuresOff).toBeUndefined();
    expect(onClose).toHaveBeenCalled();
    await entered(made.id);
  });

  it('saves the features switched off', async () => {
    render(<RoomModal onClose={vi.fn()} />);

    fireEvent.click(screen.getAllByRole('switch')[1]!);
    create('Quiet');

    const made = rooms().find((r) => r.label === 'Quiet')!;
    expect(made.featuresOff).toEqual(['chat']);
    await entered(made.id);
  });
});
