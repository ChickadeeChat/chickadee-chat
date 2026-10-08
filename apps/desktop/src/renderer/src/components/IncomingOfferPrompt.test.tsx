// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { IncomingOffer } from '../hooks/useFileTransfers';

let IncomingOfferPrompt: typeof import('./IncomingOfferPrompt').IncomingOfferPrompt;
let store: typeof import('../lib/settings').store;

beforeAll(async () => {
  window.chickadee = { settings: { userId: 'u-test' }, saveSettings: vi.fn() } as unknown as typeof window.chickadee;
  ({ IncomingOfferPrompt } = await import('./IncomingOfferPrompt'));
  ({ store } = await import('../lib/settings'));
});

afterEach(cleanup);

const offer = { transferId: 't1', fromUserId: 'u-ada', fromName: 'Ada', name: 'a.txt', size: 10 } as IncomingOffer;

describe('IncomingOfferPrompt', () => {
  it('passes no trust callback while the box is unchecked', () => {
    const accept = vi.fn();
    render(<IncomingOfferPrompt offer={offer} accept={accept} decline={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(accept).toHaveBeenCalledWith(undefined);
  });

  it('passes a callback that trusts the sender once the box is checked', () => {
    const accept = vi.fn();
    const trust = vi.spyOn(store, 'addAutoAcceptUser').mockImplementation(() => {});
    render(<IncomingOfferPrompt offer={offer} accept={accept} decline={vi.fn()} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }));
    const onReceiving = accept.mock.calls[0][0] as (o: IncomingOffer) => void;
    expect(trust).not.toHaveBeenCalled();
    onReceiving(offer);
    expect(trust).toHaveBeenCalledWith('u-ada', 'Ada');
  });
});
