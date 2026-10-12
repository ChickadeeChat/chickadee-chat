// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SettingsCardTab, SettingsTabsCard } from './SettingsCard';

afterEach(cleanup);

const tree = (openSectionId?: string) => (
  <SettingsTabsCard openSectionId={openSectionId}>
    <SettingsCardTab id="section-connection-override">first</SettingsCardTab>
    <SettingsCardTab id="section-connection-host">second</SettingsCardTab>
  </SettingsTabsCard>
);

describe('SettingsTabsCard', () => {
  it('shows the first tab, follows a search jump, and switches on click', () => {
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
});
