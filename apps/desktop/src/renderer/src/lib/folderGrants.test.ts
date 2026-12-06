import { beforeEach, describe, expect, it } from 'vitest';
import type { ServerMessage } from '@chickadee/shared';
import { resetShareHost, writeShareHost } from './sharedFolderHost';
import { shareHost } from './sharedFolderPolicy';
import { applyFolderNotice, noteWelcome, readFolderGrants, resetFolderGrants, revokeFolderGrant } from './folderGrants';

type Notice = Extract<ServerMessage, { type: 'shared-folder-notice' }>;

const notice = (from: string, shared: boolean): void => applyFolderNotice({ type: 'shared-folder-notice', from, shared } as Notice);
const host = (spaceOff: boolean): void =>
  writeShareHost(shareHost({ enabled: false, ready: false, spaceId: 's', spaceName: undefined, spaceOff, spaces: {}, viewers: [] }));
const held = (): boolean => readFolderGrants().has('h1');

beforeEach(() => {
  resetFolderGrants();
  resetShareHost();
});

describe('folderGrants', () => {
  it('a notice grants and a withdrawal ends it', () => {
    notice('h1', true);
    expect(held()).toBe(true);
    notice('h1', false);
    expect(held()).toBe(false);
  });

  it('forgets every grant on a new session, but not on a repeat welcome', () => {
    noteWelcome('me-s');
    notice('h1', true);
    noteWelcome('me-s');
    expect(held()).toBe(true);
    noteWelcome('me-s2');
    expect(held()).toBe(false);
  });

  it('forgets every grant while the owner has shared folders off, since a host cannot revoke one then', () => {
    notice('h1', true);
    host(true);
    host(false);
    expect(held()).toBe(false);
  });

  it("a refused host's grant ends", () => {
    notice('h1', true);
    revokeFolderGrant('h1');
    expect(held()).toBe(false);
  });

  it('keeps a grant re-sent after the switch returns through a repeat welcome', () => {
    noteWelcome('me-s');
    host(true);
    host(false);
    notice('h1', true);
    noteWelcome('me-s');
    expect(held()).toBe(true);
  });
});
