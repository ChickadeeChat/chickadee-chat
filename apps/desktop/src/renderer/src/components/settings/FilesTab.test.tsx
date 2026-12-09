// @vitest-environment jsdom
import type { BridgeStub } from '../../lib/bridgeStub';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetShareHost, writeShareHost } from '../../lib/sharedFolderHost';
import { shareHost } from '../../lib/sharedFolderPolicy';
import { readSetting, writeSettings } from '../../lib/settings';
import { FilesTab } from './FilesTab';

vi.mock('../../hooks/useSharedFolderStatus', () => ({ useSharedFolderStatus: () => ({ state: 'ready' }) }));

const bridge = vi.hoisted(() => ({ downloadDirectory: vi.fn(async () => 'C:/Users/me/Downloads') }));
const choose = vi.hoisted(() => vi.fn());

beforeEach(() => {
  window.chickadee = { fileTransfer: bridge, sharedFolder: { choose } } satisfies BridgeStub as unknown as typeof window.chickadee;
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
    expect(getByText(/E:\/Gone is missing/).querySelector('.danger-mark')).not.toBeNull();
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

  describe('choosing a shared folder', () => {
    const pick = () => {
      const files = [['notes.txt', 5, 1_700_000_000_000]];
      choose.mockResolvedValue({
        ok: true,
        path: 'D:/New',
        catalog: new TextEncoder().encode(JSON.stringify({ v: 1, rev: '0123456789abcdef', truncated: false, files })),
      });
      const view = render(<FilesTab />);
      fireEvent.click(view.getAllByText(/^Change/).at(-1) as HTMLElement);
      return view;
    };

    it('lists the pick and saves it only on "Share this folder"', async () => {
      const { findByText, getByText, queryByRole } = pick();
      await findByText('notes.txt');
      expect(readSetting('sharedFolderPath')).toBe('D:/Share');
      fireEvent.click(getByText('Share this folder'));
      expect(readSetting('sharedFolderPath')).toBe('D:/New');
      expect(queryByRole('dialog')).toBeNull();
    });

    it('marks a refused folder as a problem', async () => {
      choose.mockResolvedValue({ ok: false, reason: 'system' });
      const { findByText, getAllByText } = render(<FilesTab />);
      fireEvent.click(getAllByText(/^Change/).at(-1) as HTMLElement);
      expect((await findByText('Windows and program folders cannot be shared.')).querySelector('.danger-mark')).not.toBeNull();
    });

    it('keeps the previous folder when the dialog is closed', async () => {
      const { findByText, getByLabelText, queryByRole } = pick();
      await findByText('notes.txt');
      fireEvent.click(getByLabelText('Close'));
      expect(readSetting('sharedFolderPath')).toBe('D:/Share');
      expect(queryByRole('dialog')).toBeNull();
    });
  });
});
