// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCurrentRoom } from '../lib/currentRoom';
import { resetPresence } from '../lib/presence';
import { readSetting, writeSettings } from '../lib/settings';
import { RoomModal } from './RoomModal';

afterEach(cleanup);

beforeEach(() => {
  resetPresence();
  resetCurrentRoom();
  writeSettings({
    spaces: [{ id: 's', name: 'S', rooms: [{ id: 'general', label: 'General', icon: 'hash' }] }],
    activeSpaceId: 's',
  });
});

const create = (name: string): void => {
  fireEvent.change(screen.getByPlaceholderText('e.g. Raid Night'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Create room' }));
};
const rooms = () => readSetting('spaces')[0]!.rooms;

describe('RoomModal', () => {
  it('creates with no limit and every feature on unless told otherwise, then closes', () => {
    const onClose = vi.fn();
    render(<RoomModal onClose={onClose} />);

    create('Raid Night');

    const made = rooms().find((r) => r.label === 'Raid Night')!;
    expect(made.userLimit).toBeUndefined();
    expect(made.featuresOff).toBeUndefined();
    expect(onClose).toHaveBeenCalled();
  });

  it('saves the features switched off', () => {
    render(<RoomModal onClose={vi.fn()} />);

    fireEvent.click(screen.getAllByRole('switch')[1]!);
    create('Quiet');

    expect(rooms().find((r) => r.label === 'Quiet')!.featuresOff).toEqual(['chat']);
  });
});
