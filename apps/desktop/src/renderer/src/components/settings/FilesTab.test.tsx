// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetShareHost, writeShareHost } from '../../lib/sharedFolderHost';
import { shareHost } from '../../lib/sharedFolderPolicy';
import { writeSettings } from '../../lib/settings';
import { FilesTab } from './FilesTab';

vi.mock('../../hooks/useSharedFolderStatus', () => ({ useSharedFolderStatus: () => ({ state: 'ready' }) }));

const bridge = vi.hoisted(() => ({ downloadDirectory: vi.fn(async () => 'C:/Users/me/Downloads') }));

beforeEach(() => {
  window.chickadee = { fileTransfer: bridge } as unknown as typeof window.chickadee;
  resetShareHost();
  writeSettings({ sharedFolderEnabled: true, sharedFolderPath: 'D:/Share' });
});
afterEach(cleanup);

const share = (audience: 'everyone' | undefined) =>
  shareHost({
    enabled: true,
    ready: true,
    spaceId: 'space-1',
    spaceName: 'Den',
    spaceOff: false,
    spaces: audience ? { 'space-1': audience } : {},
    viewers: [],
  });

describe('FilesTab', () => {
  it('paints the shared folder live only while someone in this Space can browse it', () => {
    const { getByText } = render(<FilesTab />);
    const live = () => getByText('D:/Share').classList.contains('folder-path--live');
    expect(live()).toBe(false);
    act(() => writeShareHost(share('everyone')));
    expect(live()).toBe(true);
    act(() => writeShareHost(share(undefined)));
    expect(live()).toBe(false);
  });

  it('shows where received files actually go when the chosen folder is gone', async () => {
    writeSettings({ downloadDirectory: 'E:/Gone' });
    const { findByText, getByText } = render(<FilesTab />);
    expect((await findByText('C:/Users/me/Downloads')).classList.contains('folder-path--live')).toBe(true);
    expect(getByText(/E:\/Gone is missing/)).toBeTruthy();
  });

  it('asks again when another folder is chosen, and shows it while it is there', async () => {
    writeSettings({ downloadDirectory: 'E:/Gone' });
    const { findByText, queryByText } = render(<FilesTab />);
    await findByText(/E:\/Gone is missing/);
    bridge.downloadDirectory.mockResolvedValueOnce('D:/In');
    act(() => writeSettings({ downloadDirectory: 'D:/In' }));
    expect((await findByText('D:/In')).classList.contains('folder-path--live')).toBe(true);
    expect(queryByText(/is missing/)).toBeNull();
  });
});
