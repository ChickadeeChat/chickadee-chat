import { vi, type Mock } from 'vitest';
import { useSlice } from '../hooks/useSlice';
import type { LocalCapture } from './localCapture';

const INITIAL: LocalCapture = { mic: null, micFailed: false, camera: null, screen: null, screenSource: null };
let state = INITIAL;
const listeners = new Set<() => void>();

const subscribeLocalCapture = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

interface LocalCaptureFake {
  readLocalCapture: () => LocalCapture;
  subscribeLocalCapture: (listener: () => void) => () => void;
  useLocalCapture: <T>(select: (capture: LocalCapture) => T, isEqual?: (a: T, b: T) => boolean) => T;
  toggleCamera: Mock<() => void>;
  stopCamera: Mock<() => void>;
  startScreenShare: Mock<(sourceId: string, withAudio: boolean) => void>;
  stopScreenShare: Mock<() => void>;
  setMicEnabled: Mock<(on: boolean) => void>;
  holdMic: Mock<() => () => void>;
  set: (change: Partial<LocalCapture>) => void;
  reset: () => void;
}

/** Test-only stand-in for lib/localCapture.ts: `vi.mock` the module with it and drive state with `set`. */
export const localCaptureFake: LocalCaptureFake = {
  readLocalCapture: (): LocalCapture => state,
  subscribeLocalCapture,
  useLocalCapture: <T>(select: (capture: LocalCapture) => T, isEqual?: (a: T, b: T) => boolean): T =>
    useSlice(subscribeLocalCapture, () => state, select, isEqual),
  toggleCamera: vi.fn(),
  stopCamera: vi.fn(),
  startScreenShare: vi.fn(),
  stopScreenShare: vi.fn(),
  setMicEnabled: vi.fn(),
  holdMic: vi.fn(() => () => {}),
  set(change: Partial<LocalCapture>): void {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  },
  reset(): void {
    state = INITIAL;
    for (const listener of listeners) listener();
    for (const fn of [this.toggleCamera, this.stopCamera, this.startScreenShare, this.stopScreenShare, this.setMicEnabled]) fn.mockReset();
    this.holdMic.mockReset().mockImplementation(() => () => {});
  },
};
