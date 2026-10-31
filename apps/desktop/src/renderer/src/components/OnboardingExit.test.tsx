// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { OnboardingExit } from './OnboardingExit';

// jsdom has no AnimationEvent, so React DOM would listen for the prefixed
// webkitAnimationEnd, which Chromium never fires. It has to exist before react-dom loads.
vi.hoisted(() => {
  if (!('AnimationEvent' in globalThis)) Object.assign(globalThis, { AnimationEvent: class extends Event {} });
});

describe('OnboardingExit', () => {
  afterEach(cleanup);

  it('fades only when onboarding ends, then unmounts', () => {
    const { container, rerender } = render(<OnboardingExit onboarding />);
    expect(container.querySelector('.onboarding-exit')).toBeNull();

    rerender(<OnboardingExit onboarding={false} />);
    const fade = container.querySelector('.onboarding-exit');
    expect(fade).not.toBeNull();

    fireEvent.animationEnd(fade!);
    expect(container.querySelector('.onboarding-exit')).toBeNull();
  });

  it('never fades for a user who was not onboarding', () => {
    const { container, rerender } = render(<OnboardingExit onboarding={false} />);
    rerender(<OnboardingExit onboarding={false} />);
    expect(container.querySelector('.onboarding-exit')).toBeNull();
  });
});
