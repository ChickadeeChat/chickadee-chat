import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeFolderBrowser, openFolderBrowser, readFolderBrowser, subscribeFolderBrowser } from './folderBrowser';

afterEach(closeFolderBrowser);

describe('folderBrowser', () => {
  it('opens and closes, notifying each change', () => {
    const listener = vi.fn();
    const stop = subscribeFolderBrowser(listener);
    openFolderBrowser('u1', 'Ada');
    expect(readFolderBrowser()).toEqual({ userId: 'u1', name: 'Ada' });
    closeFolderBrowser();
    expect(readFolderBrowser()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it('ignores a write that changes nothing', () => {
    const listener = vi.fn();
    const stop = subscribeFolderBrowser(listener);
    closeFolderBrowser();
    openFolderBrowser('u1', 'Ada');
    openFolderBrowser('u1', 'Ada');
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops notifying after unsubscribe', () => {
    const listener = vi.fn();
    subscribeFolderBrowser(listener)();
    openFolderBrowser('u1', 'Ada');
    expect(listener).not.toHaveBeenCalled();
  });
});
