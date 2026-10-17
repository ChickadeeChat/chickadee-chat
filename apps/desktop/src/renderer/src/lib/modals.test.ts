// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeSettings } from './settings';
import { joinRoom, leaveRoom, resetCurrentRoom } from './currentRoom';
import { resetPresence } from './presence';
import { closeModal, openModal, readOpenModal, resetModals } from './modals';

beforeEach(() => {
  resetPresence();
  resetCurrentRoom();
  writeSettings({
    spaces: [{ id: 's', name: 'S', rooms: [{ id: 'a', label: 'A', icon: 'hash' }, { id: 'b', label: 'B', icon: 'hash' }] }],
    activeSpaceId: 's',
  });
});

afterEach(() => {
  resetModals();
  resetCurrentRoom();
});

describe('the open modal slot', () => {
  it('starts empty, and opening a modal replaces whatever is open', () => {
    expect(readOpenModal()).toBeNull();
    openModal({ kind: 'settings', tab: 'audio' });
    openModal({ kind: 'about', tab: 'help' });
    expect(readOpenModal()).toEqual({ kind: 'about', tab: 'help' });
  });

  it('closes', () => {
    openModal({ kind: 'createRoom' });
    closeModal();
    expect(readOpenModal()).toBeNull();
  });

  it('closes the screen picker when the room is left, and nothing else', () => {
    joinRoom('a');
    openModal({ kind: 'screenPicker' });
    leaveRoom();
    expect(readOpenModal()).toBeNull();

    joinRoom('a');
    openModal({ kind: 'settings', tab: 'profile' });
    leaveRoom();
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'profile' });
  });

  it('keeps the screen picker across a direct room switch', () => {
    joinRoom('a');
    openModal({ kind: 'screenPicker' });
    joinRoom('b');
    expect(readOpenModal()).toEqual({ kind: 'screenPicker' });
  });
});
