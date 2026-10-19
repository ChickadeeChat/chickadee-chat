// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readOpenModal, resetModals } from '../lib/modals';
import { readSetting, writeSettings } from '../lib/settings';
import { PanelHead } from './PanelHead';

afterEach(() => {
  cleanup();
  resetModals();
});

describe('PanelHead', () => {
  it('folded: shows the children and one button that opens the search', () => {
    const onOpenSearch = vi.fn();
    render(
      <PanelHead panel="chat" search={null} onOpenSearch={onOpenSearch} onCloseSearch={() => {}}>
        <span>tabs</span>
      </PanelHead>,
    );
    expect(screen.getByText('tabs')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Search and settings'));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);
  });

  it('folded: no button without onOpenSearch', () => {
    render(<PanelHead panel="chat" search={null} onCloseSearch={() => {}} />);
    expect(screen.queryByLabelText('Search and settings')).toBeNull();
  });

  it('unfolded: hides the children and the menu, shows the search with settings and close', () => {
    const onCloseSearch = vi.fn();
    render(
      <PanelHead
        panel="soundboard"
        search={<input aria-label="the search" />}
        onOpenSearch={() => {}}
        onCloseSearch={onCloseSearch}
      >
        <span>chips</span>
      </PanelHead>,
    );
    expect(screen.queryByText('chips')).toBeNull();
    expect(screen.queryByLabelText('Search and settings')).toBeNull();
    expect(screen.getByLabelText('the search')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Soundboard settings'));
    expect(readOpenModal()).toEqual({ kind: 'settings', tab: 'soundboard' });
    fireEvent.click(screen.getByLabelText('Close search'));
    expect(onCloseSearch).toHaveBeenCalledTimes(1);
  });

  it('right-click opens the panel menu, and Close writes the panel hidden', () => {
    writeSettings({ chatVisible: true });
    render(<PanelHead panel="chat" search={null} onCloseSearch={() => {}} />);
    fireEvent.contextMenu(document.querySelector('.panel-head')!);
    expect(screen.getByText('Chat settings')).toBeTruthy();
    fireEvent.click(screen.getByText('Close Chat'));
    expect(readSetting('chatVisible')).toBe(false);
    expect(screen.queryByText('Close Chat')).toBeNull();
  });

  it('right-click opens no panel menu while the search is open', () => {
    render(<PanelHead panel="chat" search={<input aria-label="the search" />} onCloseSearch={() => {}} />);
    fireEvent.contextMenu(document.querySelector('.panel-head')!);
    expect(screen.queryByText('Close Chat')).toBeNull();
  });
});
