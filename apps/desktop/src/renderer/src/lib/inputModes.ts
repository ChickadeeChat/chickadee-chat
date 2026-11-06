import type { LucideIcon } from 'lucide-react';
import { Hand, MicAudioLines } from 'lucide-react';

export type InputMode = 'voice' | 'ptt';

/** One icon per input mode so the mode is recognizable at a glance even
    without the text label next to it (e.g. the compact-mode mini button). */
export const INPUT_MODE_ICONS: Record<InputMode, LucideIcon> = {
  voice: MicAudioLines,
  ptt: Hand,
};

export const INPUT_MODE_LABELS: Record<InputMode, string> = {
  voice: 'Voice',
  ptt: 'Push-to-Talk',
};
