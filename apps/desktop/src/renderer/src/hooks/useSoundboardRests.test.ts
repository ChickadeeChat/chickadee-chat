// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BOARD_REST, STOP_REST, type RestListener } from '../lib/soundboardTriggers';
import { useSoundboardRests } from './useSoundboardRests';

describe('useSoundboardRests', () => {
  it('rests a clip under its own key or the board, and Stop only under its own', () => {
    let push: RestListener = () => {};
    const { result } = renderHook(() =>
      useSoundboardRests((listener) => {
        push = listener;
        return () => {};
      }),
    );
    const at = Date.now();
    act(() => push(BOARD_REST, at + 1000));
    expect(result.current('custom:a', at)).toBe(true);
    expect(result.current(STOP_REST, at)).toBe(false);
    act(() => push(STOP_REST, at + 1000));
    expect(result.current(STOP_REST, at)).toBe(true);
    expect(result.current('custom:a', at + 1000)).toBe(false);
  });
});
