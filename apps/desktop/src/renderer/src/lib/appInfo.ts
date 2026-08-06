// Deliberately NOT a hardcoded version number: reaching the fallback means the
// preload bridge is missing or main passed no config, i.e. something is broken
// enough that a confident-looking version would be misinformation (and the last
// one hardcoded here silently drifted three releases behind). The one place the
// displayed string is decided, so preload keeps appVersion '' rather than
// inventing its own default.
export function getAppVersion(): string {
  return window.chickadee?.appVersion || 'unknown';
}
