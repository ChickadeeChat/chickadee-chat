// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SettingsModal } from './SettingsModal';

/** Where a settings search or a sidebar link lands: the tab, the revealed pane or disclosure, and the scroll. */

const scrollIntoView = vi.fn();

beforeAll(() => {
  Element.prototype.scrollIntoView = scrollIntoView;
  globalThis.IntersectionObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof IntersectionObserver;
});

beforeEach(() => {
  scrollIntoView.mockClear();
});

afterEach(cleanup);

function renderModal(): void {
  render(
    <SettingsModal
      onClearChatHistory={vi.fn()}
      onClose={vi.fn()}
      initialTab="ui"
    />,
  );
}

/** Types `query` into the sidebar search and clicks the result labelled `label`. */
function searchAndOpen(query: string, label: string): void {
  const input = screen.getByLabelText('Search settings');
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: query } });
  fireEvent.click(screen.getByText(label).closest('button')!);
}

/** What `scrollIntoView` was last called on. */
const scrolledTo = (): Element | undefined => scrollIntoView.mock.contexts.at(-1) as Element | undefined;

describe('SettingsModal jumps', () => {
  it('opens on a section: selects its pane and scrolls to it', () => {
    render(
      <SettingsModal
        onClearChatHistory={vi.fn()}
        onClose={vi.fn()}
        initialTab="connection"
        initialSection="section-connection-host"
      />,
    );
    expect(screen.getByRole('tab', { name: 'Hosting on this PC' }).getAttribute('aria-selected')).toBe('true');
    expect(scrolledTo()).toBe(document.getElementById('section-connection-host'));
  });

  it('shows the tabs-card pane a search result names, then scrolls to it', () => {
    renderModal();
    searchAndOpen('firewall', 'Hosted on this PC');
    const host = document.getElementById('section-connection-host');
    expect(host).not.toBeNull();
    expect(host!.contains(scrolledTo()!)).toBe(true);
  });

  it('opens the Video "Custom" disclosure for a row inside it and scrolls to the row', () => {
    renderModal();
    searchAndOpen('Per-stream bitrate', 'Per-stream bitrate');
    const row = document.querySelector('[data-row="videoQuality"]');
    expect(row).not.toBeNull();
    expect(scrolledTo()).toBe(row);
  });

  it('leaves the disclosure closed for its section link', () => {
    renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    fireEvent.click(screen.getByRole('button', { name: 'Video upload bandwidth' }));
    expect(document.getElementById('section-video-quality')).not.toBeNull();
    expect(document.querySelector('[data-row="videoQuality"]')).toBeNull();
    expect(scrolledTo()).toBe(document.getElementById('section-video-quality'));
  });

  it('switches the soundboard to its Positions view', () => {
    renderModal();
    searchAndOpen('f1', 'Trigger positions');
    expect(document.getElementById('section-soundboard-positions')).not.toBeNull();
    expect(document.getElementById('section-soundboard-catalog')).toBeNull();
  });
});
