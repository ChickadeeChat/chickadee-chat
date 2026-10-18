// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { localCaptureFake as capture } from '../../lib/localCaptureFake';
import { AudioTab } from './AudioTab';

vi.mock('../../lib/localCapture', async () => (await import('../../lib/localCaptureFake')).localCaptureFake);

afterEach(() => {
  cleanup();
  capture.reset();
});

it('holds the mic open while it shows, and lets it go when it closes', () => {
  const release = vi.fn();
  capture.holdMic.mockReturnValue(release);

  const { unmount } = render(<AudioTab />);
  expect(capture.holdMic).toHaveBeenCalledTimes(1);
  expect(release).not.toHaveBeenCalled();

  unmount();
  expect(release).toHaveBeenCalledTimes(1);
});
