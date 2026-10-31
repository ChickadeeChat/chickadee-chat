import { useState } from 'react';

/**
 * Fades the onboarding canvas out over the app once onboarding ends, since the
 * dialog unmounts the moment the display name lands.
 */
export function OnboardingExit({ onboarding }: { onboarding: boolean }): React.JSX.Element | null {
  const [was, setWas] = useState(onboarding);
  const [fading, setFading] = useState(false);
  // Set during render, not in an effect: an effect would let one frame of the bare app through.
  if (was !== onboarding) {
    setWas(onboarding);
    setFading(!onboarding);
  }
  if (!fading) return null;
  return (
    <div
      className="backdrop backdrop--scrim backdrop--modal backdrop--onboarding onboarding-exit"
      onAnimationEnd={() => setFading(false)}
    />
  );
}
