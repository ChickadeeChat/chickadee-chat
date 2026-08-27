export const DB_MIN = -50;
export const DB_MAX = -10;

export const GATE_THRESHOLD_MIN = 0.0032;
export const GATE_THRESHOLD_MAX = 0.3162;
export const DEFAULT_VAD_THRESHOLD = 0.0316;
export const METER_FULL_SCALE = GATE_THRESHOLD_MAX;

export const rmsToDb = (rms: number): number =>
  rms <= 0 ? DB_MIN : Math.max(DB_MIN, Math.min(DB_MAX, 20 * Math.log10(rms)));

export const dbToRms = (db: number): number => Math.pow(10, db / 20);

/** Maps linear RMS threshold (0..1) to a perceptual 0..100% slider position (-50 to -10 dBFS). */
export const thresholdToPct = (t: number): number => {
  if (t <= 0) return 0;
  const db = rmsToDb(t);
  return Math.max(0, Math.min(100, Math.round(((db - DB_MIN) / (DB_MAX - DB_MIN)) * 100)));
};

/** Maps perceptual 0..100% slider position to linear RMS threshold. */
export const pctToThreshold = (pct: number): number => {
  const clamped = Math.max(0, Math.min(100, pct));
  const db = DB_MIN + (clamped / 100) * (DB_MAX - DB_MIN);
  return Math.round(dbToRms(db) * 10000) / 10000;
};
