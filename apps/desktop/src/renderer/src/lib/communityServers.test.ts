// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommunityServer } from '@chickadee/shared';
import { loadCommunityServers, resetCommunityServers, useCommunityServers } from './communityServers';
import { act, renderHook, waitFor } from '@testing-library/react';

const LIST: CommunityServer[] = [{ name: 'Alpha', url: 'wss://alpha.example', backups: [] }];
const communityServers = vi.fn();

function config(communityListHost: string): void {
  window.chickadee = { communityListHost, communityServers } satisfies BridgeStub as unknown as typeof window.chickadee;
}

beforeEach(() => {
  communityServers.mockReset();
  resetCommunityServers();
  config('list.example');
});

afterEach(() => {
  window.chickadee = undefined as unknown as typeof window.chickadee;
});

describe('community servers store', () => {
  it('does not ask main when the build has no list', () => {
    config('');
    loadCommunityServers();
    expect(communityServers).not.toHaveBeenCalled();
  });

  it('retries after a failed fetch and keeps a good list', async () => {
    communityServers.mockResolvedValueOnce(null).mockResolvedValueOnce(LIST);
    const { result } = renderHook(() => useCommunityServers());
    await waitFor(() => expect(result.current).toBeNull());
    act(() => loadCommunityServers());
    await waitFor(() => expect(result.current).toEqual(LIST));
    expect(communityServers).toHaveBeenCalledTimes(2);
    act(() => loadCommunityServers());
    expect(communityServers).toHaveBeenCalledTimes(2);
  });

  it('does not ask while a request is out, or when the hook is not loading', () => {
    communityServers.mockReturnValue(new Promise(() => {}));
    renderHook(() => useCommunityServers(false));
    expect(communityServers).not.toHaveBeenCalled();
    loadCommunityServers();
    loadCommunityServers();
    expect(communityServers).toHaveBeenCalledTimes(1);
  });
});
