// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { generateBadgeOverlay } from './trayIcon';

afterEach(() => vi.restoreAllMocks());

it('draws the taskbar badge on a CPU canvas, so its encode does not wait on a GPU readback', () => {
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  generateBadgeOverlay(5);
  expect(getContext).toHaveBeenCalledWith('2d', { willReadFrequently: true });
});
