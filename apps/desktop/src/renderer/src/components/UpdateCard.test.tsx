// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { UpdateCard } from './UpdateCard';

const noop = (): void => {};

afterEach(cleanup);

describe('UpdateCard', () => {
  it('says a download failed and offers Download again', () => {
    render(<UpdateCard status="available" version="1.0.0" percent={0} error="net::ERR_CONNECTION_RESET" releaseNotes={null} onDownload={noop} onInstall={noop} onDismiss={noop} />);

    expect(screen.getByText('Download failed · Try again')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download' })).toBeTruthy();
    expect(screen.queryByText(/ERR_CONNECTION_RESET/)).toBeNull();
  });

  it('says nothing of a failure before any download', () => {
    render(<UpdateCard status="available" version="1.0.0" percent={0} error={null} releaseNotes={null} onDownload={noop} onInstall={noop} onDismiss={noop} />);

    expect(screen.queryByText(/Download failed/)).toBeNull();
  });
});
