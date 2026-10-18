import type { VideoQuality } from '@chickadee/shared';
import { writeSettings } from '../../lib/settings';
import { RESOLUTION_MAP } from '../../webrtc/mediaConstraints';

// Settings → Video and the control-bar Video menu both offer these, so the two cannot drift.
type Option = { value: string; label: string };

/** Every resolution capture supports, highest first; a screen share offers none below 720p. */
export function resolutionOptions(kind: 'camera' | 'screen'): Option[] {
  return Object.entries(RESOLUTION_MAP)
    .sort(([, a], [, b]) => b.height - a.height)
    .filter(([value]) => kind === 'camera' || value !== '480p')
    .map(([value]) => ({ value, label: value }));
}

export function framerateOptions(kind: 'camera' | 'screen'): Option[] {
  return ['60', '30', '15'].map((value) => ({
    value,
    label: kind === 'screen' && value === '30' ? '30 fps (recommended)' : `${value} fps`,
  }));
}

/**
 * Video quality and upload limit are one decision, not two. They used to be
 * separate selects sitting next to each other, which was misleading in both
 * directions: the budget is a `min()` over the tier cap, so above ~3 watchers
 * the tier stops changing anything, and a fixed recommended budget was
 * recommended even under the tier that cannot use it.
 *
 * A preset is DERIVED from the two stored keys rather than stored itself, no
 * new settings key, no migration, and no third value that can disagree with the
 * pair it summarises. An off-table pair (set through the Custom disclosure)
 * simply reads as Custom.
 */
export interface QualityPreset {
  id: string;
  label: string;
  /** For the control-bar Video menu, which is 240px wide and has no room for the Mbps figure. */
  short: string;
  videoQuality: VideoQuality;
  uploadBudgetMbps: number;
}

export const CUSTOM_PRESET_ID = 'custom';

export const QUALITY_PRESETS: readonly QualityPreset[] = [
  { id: 'very-high', label: 'Very High (up to 50 Mbps upload)', short: 'Very High', videoQuality: 'max', uploadBudgetMbps: 50 },
  { id: 'high', label: 'High (up to 30 Mbps upload)', short: 'High', videoQuality: 'high', uploadBudgetMbps: 30 },
  { id: 'medium', label: 'Medium (up to 20 Mbps upload)', short: 'Medium', videoQuality: 'high', uploadBudgetMbps: 20 },
  { id: 'low', label: 'Low (up to 10 Mbps upload)', short: 'Low', videoQuality: 'saver', uploadBudgetMbps: 10 },
];

export function presetIdFor(videoQuality: VideoQuality, uploadBudgetMbps: number): string {
  const hit = QUALITY_PRESETS.find(
    (p) => p.videoQuality === videoQuality && p.uploadBudgetMbps === uploadBudgetMbps,
  );
  return hit ? hit.id : CUSTOM_PRESET_ID;
}

export function presetById(id: string): QualityPreset | undefined {
  return QUALITY_PRESETS.find((p) => p.id === id);
}

/** Both keys in one write, so a pick saves and re-encodes once. 'Custom' is a state, not a choice: it writes nothing. */
export function applyPreset(id: string): void {
  const preset = presetById(id);
  if (preset) writeSettings({ videoQuality: preset.videoQuality, uploadBudgetMbps: preset.uploadBudgetMbps });
}
