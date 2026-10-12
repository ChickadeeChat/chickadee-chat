// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsCardTab, SettingsTabsCard } from './SettingsCard';
import { JumpContext } from './settingsJump';

afterEach(cleanup);

const tree = (section?: string) => (
  <JumpContext.Provider value={{ target: section ? { tab: 'connection', section, seq: 1 } : null, jumpTo: () => {} }}>
    <SettingsTabsCard>
      <SettingsCardTab id="section-connection-override">first</SettingsCardTab>
      <SettingsCardTab id="section-connection-host">second</SettingsCardTab>
    </SettingsTabsCard>
  </JumpContext.Provider>
);

describe('SettingsTabsCard', () => {
  it('shows the first tab, follows a jump, and switches on click', () => {
    const { container, rerender, getAllByRole } = render(tree());
    expect(container.querySelector('#section-connection-override')).not.toBeNull();
    expect(container.querySelector('#section-connection-host')).toBeNull();

    rerender(tree('section-connection-host'));
    expect(container.querySelector('#section-connection-host')?.textContent).toBe('second');
    expect(container.querySelector('#section-connection-override')).toBeNull();

    fireEvent.click(getAllByRole('tab')[0]);
    expect(container.querySelector('#section-connection-override')).not.toBeNull();
    expect(container.querySelector('#section-connection-host')).toBeNull();
  });

  it('is one tab stop whose arrows wrap, select and focus', () => {
    const { container, getAllByRole } = render(tree());
    const tabs = getAllByRole('tab');
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1]);
    expect(tabs[0].getAttribute('aria-controls')).toBe('section-connection-override');

    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
    expect(container.querySelector('#section-connection-host')?.getAttribute('aria-labelledby')).toBe('tab-section-connection-host');
    expect(document.activeElement).toBe(getAllByRole('tab')[1]);

    fireEvent.keyDown(getAllByRole('tab')[1], { key: 'Home' });
    expect(container.querySelector('#section-connection-override')).not.toBeNull();
  });
});
