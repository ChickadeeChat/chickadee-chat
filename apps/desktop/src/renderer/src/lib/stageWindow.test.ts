// @vitest-environment jsdom
import type { BridgeStub } from './bridgeStub';
import { STAGE_WINDOW_NAME } from '@chickadee/shared';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { StageWindowState } from '../../../ipc/channels';

const env = vi.hoisted(() => ({
  onState: null as ((state: StageWindowState | null) => void) | null,
  onRoom: null as (() => void) | null,
}));

vi.mock('./currentRoom', () => ({
  subscribeCurrentRoom: (listener: () => void) => {
    env.onRoom = listener;
    return () => {};
  },
}));

let stage: typeof import('./stageWindow');

beforeAll(async () => {
  window.chickadee = {
    stageWindow: { control: vi.fn(), onState: (fn: NonNullable<typeof env.onState>) => { env.onState = fn; return () => {}; } },
  } satisfies BridgeStub as unknown as typeof window.chickadee;
  stage = await import('./stageWindow');
});

function fakeWindow() {
  const doc = document.implementation.createHTMLDocument('');
  const win = { document: doc, focus: vi.fn(), close: vi.fn() };
  const open = vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
  return { doc, win, open };
}

afterEach(() => {
  stage.returnStage();
  vi.restoreAllMocks();
  document.head.replaceChildren();
  document.documentElement.removeAttribute('data-theme');
});

describe('stage window', () => {
  it('opens the window main allows, with our stylesheets and theme, and renders into its root', () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.setAttribute('href', './assets/app.css');
    const style = document.createElement('style');
    style.textContent = '.screen{}';
    document.head.append(link, style);
    document.documentElement.setAttribute('data-theme', 'light');
    const { doc, open } = fakeWindow();

    stage.popOutStage();

    expect(open).toHaveBeenCalledWith('about:blank', STAGE_WINDOW_NAME);
    expect(doc.head.querySelector('link')?.getAttribute('href')).toBe(link.href);
    expect(doc.head.querySelector('style')?.textContent).toBe('.screen{}');
    expect(doc.documentElement.getAttribute('data-theme')).toBe('light');
    expect(stage.readStageWindow()).toEqual({ root: doc.getElementById('root'), visible: true, fullScreen: false });
  });

  it('follows the theme and drops an attribute we drop', async () => {
    const { doc } = fakeWindow();
    stage.popOutStage();

    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.setAttribute('data-mirror-camera', '');
    await Promise.resolve();
    expect(doc.documentElement.getAttribute('data-theme')).toBe('dark');
    document.documentElement.removeAttribute('data-mirror-camera');
    await Promise.resolve();
    expect(doc.documentElement.hasAttribute('data-mirror-camera')).toBe(false);
  });

  it('raises the open window instead of opening it again, which would blank it', () => {
    const { win, open } = fakeWindow();
    stage.popOutStage();
    stage.popOutStage();
    expect(open).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(1);
  });

  it("takes main's state, and forgets the window once main says it closed", () => {
    fakeWindow();
    stage.popOutStage();

    env.onState!({ visible: false, fullScreen: true });
    expect(stage.readStageWindow()).toMatchObject({ visible: false, fullScreen: true });
    env.onState!(null);
    expect(stage.readStageWindow()).toBeNull();
  });

  it('Bring back and a room change close it', () => {
    const { win } = fakeWindow();
    stage.popOutStage();
    stage.returnStage();
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(stage.readStageWindow()).toBeNull();

    stage.popOutStage();
    env.onRoom!();
    expect(win.close).toHaveBeenCalledTimes(2);
    expect(stage.readStageWindow()).toBeNull();
  });

  it('stays closed when main refuses to open it', () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    stage.popOutStage();
    expect(stage.readStageWindow()).toBeNull();
  });
});
