export interface VoicePackFile {
  name: string;
  bytes: number;
  sha256: string;
}

export interface VoicePackManifest {
  files: VoicePackFile[];
}

/** Ready only when every manifest file is on disk at its exact size; the hash was checked before the rename. */
export function packState(manifest: VoicePackManifest, onDisk: ReadonlyMap<string, number>): 'ready' | 'missing' {
  return manifest.files.every((file) => onDisk.get(file.name) === file.bytes) ? 'ready' : 'missing';
}

/** Names the manifest does not list: files of an older pack, and `.part` leftovers. */
export function strayFiles(manifest: VoicePackManifest, names: readonly string[]): string[] {
  const known = new Set(manifest.files.map((file) => file.name));
  return names.filter((name) => !known.has(name));
}

/** Keys are content hashes, so a new pack never overwrites an object an older app still downloads. */
export function fileUrl(base: string, file: VoicePackFile): string {
  return `${base}/${file.sha256}`;
}

export function totalBytes(manifest: VoicePackManifest): number {
  return manifest.files.reduce((sum, file) => sum + file.bytes, 0);
}
