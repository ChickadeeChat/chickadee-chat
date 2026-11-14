// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localCaptureFake as capture } from '../lib/localCaptureFake';
import { subscribeOutbox, type OutboxMessage } from '../lib/outbox';
import { claimStage, offerTakeover, readPendingTakeover, resetStageSlot } from '../lib/stageSlot';
import { StageTakeoverPrompt } from './StageTakeoverPrompt';

vi.mock('../lib/localCapture', async () => (await import('../lib/localCaptureFake')).localCaptureFake);

const sent: OutboxMessage[] = [];
let unsubscribe = () => {};

beforeEach(() => {
  capture.reset();
  resetStageSlot();
  sent.length = 0;
  unsubscribe = subscribeOutbox((m) => sent.push(m));
});

afterEach(() => {
  cleanup();
  unsubscribe();
});

describe('StageTakeoverPrompt', () => {
  it('renders nothing without a take-over', () => {
    const { container } = render(<StageTakeoverPrompt />);
    expect(container.textContent).toBe('');
  });

  it('forces the claim when taking over, and closes', () => {
    capture.set({ camera: {} as MediaStream });
    render(<StageTakeoverPrompt />);
    act(() => {
      claimStage('camera');
      offerTakeover('Bob');
    });
    sent.length = 0;
    expect(screen.getByText(/Bob is streaming on the stage/)).toBeTruthy();
    fireEvent.click(screen.getByText('Take over'));
    expect(sent).toEqual([{ type: 'claim-spotlight', kind: 'camera', force: true }]);
    expect(readPendingTakeover()).toBeNull();
    expect(screen.queryByText('Take over')).toBeNull();
  });

  it('stops our screen share when declining a screen take-over', () => {
    capture.set({ screen: {} as MediaStream });
    render(<StageTakeoverPrompt />);
    act(() => {
      claimStage('screen');
      offerTakeover('Bob');
    });
    fireEvent.click(screen.getByText('Stop sharing'));
    expect(capture.stopScreenShare).toHaveBeenCalledTimes(1);
    expect(readPendingTakeover()).toBeNull();
  });
});
