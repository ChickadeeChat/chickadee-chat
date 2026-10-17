// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { Settings } from 'lucide-react';
import { ChevronMenu } from './ChevronMenu';
import { Modal } from './Modal';
import { SettingsShell } from './settings/SettingsShell';

afterEach(cleanup);

describe('Escape across overlay frames', () => {
  it('closes a ChevronMenu', () => {
    const onClose = vi.fn();
    render(
      <ChevronMenu anchorRect={{ top: 100, bottom: 120, left: 10, width: 20 } as DOMRect} onClose={onClose} className="audio-menu">
        <div>item</div>
      </ChevronMenu>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes only the nested Modal over a SettingsShell', () => {
    const closeShell = vi.fn();
    const closeModal = vi.fn();
    const nav = [{ tabs: [{ id: 'a', label: 'A', icon: Settings }] }];
    render(
      <>
        <SettingsShell nav={nav} active="a" onSelect={vi.fn()} onClose={closeShell}>
          <div>cards</div>
        </SettingsShell>
        <Modal title="Sure?" nested onClose={closeModal}>
          <div>body</div>
        </Modal>
      </>,
    );
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(closeModal).toHaveBeenCalledTimes(1);
    expect(closeShell).not.toHaveBeenCalled();
  });
});
