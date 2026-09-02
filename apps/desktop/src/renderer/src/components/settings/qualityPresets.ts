import type { VideoQuality } from '@chickadee/shared';

/**
 * Video quality and upload limit are one decision, not two. They used to be
 * separate selects sitting next to each other, which was misleading in both
 * directions: the budget is a `min()` over the tier cap, so above ~3 watchers
 * the tier stops changing anything, and a fixed "12 Mbps (recommended)" was
 * recommended even under the tier that cannot use it.
 *
 * A preset is DERIVED from the two stored keys rather than stored itself — no
 * new settings key, no migration, and no third value that can disagree with the
 * pair it summarises. An off-table pair (set through the Custom disclosure)
 * simply reads as Custom.
 */
export interface QualityPreset {
  id: string;
  label: string;
  videoQuality: VideoQuality;
  uploadBudgetMbps: number;
}

export const CUSTOM_PRESET_ID = 'custom';

/** Best-first, like the other tier lists (resolution/framerate lists ascend; tiers descend). */
export const QUALITY_PRESETS: readonly QualityPreset[] = [
  { id: 'maximum', label: 'Maximum — up to 30 Mbps up', videoQuality: 'max', uploadBudgetMbps: 30 },
  { id: 'high', label: 'High — up to 12 Mbps up (recommended)', videoQuality: 'high', uploadBudgetMbps: 12 },
  { id: 'medium', label: 'Medium — up to 10 Mbps up', videoQuality: 'balanced', uploadBudgetMbps: 10 },
  { id: 'low', label: 'Low — up to 5 Mbps up', videoQuality: 'saver', uploadBudgetMbps: 5 },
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
