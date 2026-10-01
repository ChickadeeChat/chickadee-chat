// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetShareHost, writeShareHost } from '../../lib/sharedFolderHost';
import { shareHost } from '../../lib/sharedFolderPolicy';
import { writeSettings } from '../../lib/settings';
import { FilesTab } from './FilesTab';

vi.mock('../../hooks/useSharedFolderStatus', () => ({ useSharedFolderStatus: () => ({ state: 'ready' }) }));

beforeEach(() => {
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
});
