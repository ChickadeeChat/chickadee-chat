// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { resetPresence, writePresence } from './presence';
import { store } from './settings';
import { closeUserMenu, openUserMenu, readUserMenu, resetUserMenu } from './userMenu';

const connect = (): void => writePresence((s) => ({ ...s, status: 'connected' }));

beforeEach(() => {
  resetUserMenu();
  resetPresence();
});

describe('userMenu', () => {
  it('opens for another person while connected', () => {
    connect();
    openUserMenu('u1', 'Ada', 10, 20, 5);
    expect(readUserMenu()).toEqual({ userId: 'u1', name: 'Ada', x: 10, y: 20, flipY: 5 });
  });

  it('ignores ourselves', () => {
    connect();
    openUserMenu(store.getUserId(), 'Me', 1, 2);
    expect(readUserMenu()).toBeNull();
  });

  it('ignores an open while not connected', () => {
    openUserMenu('u1', 'Ada', 1, 2);
    expect(readUserMenu()).toBeNull();
  });

  it('closes when the status leaves connected', () => {
    connect();
    openUserMenu('u1', 'Ada', 1, 2);
    writePresence((s) => ({ ...s, status: 'reconnecting' }));
    expect(readUserMenu()).toBeNull();
  });

  it('stays open across a presence write that keeps connected', () => {
    connect();
    openUserMenu('u1', 'Ada', 1, 2);
    writePresence((s) => ({ ...s }));
    expect(readUserMenu()).not.toBeNull();
  });

  it('closes', () => {
    connect();
    openUserMenu('u1', 'Ada', 1, 2);
    closeUserMenu();
    expect(readUserMenu()).toBeNull();
  });
});
