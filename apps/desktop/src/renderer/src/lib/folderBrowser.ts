import { createModuleStore } from './moduleStore';

/** The shared folder being browsed, if any: the one copy, so any row or menu opens it and the host renders it. */
const target = createModuleStore<{ userId: string; name: string } | null>(null, (a, b) => a?.userId === b?.userId && a?.name === b?.name);

export const readFolderBrowser = target.read;

export const subscribeFolderBrowser = target.subscribe;

export function openFolderBrowser(userId: string, name: string): void {
  target.write({ userId, name });
}

export function closeFolderBrowser(): void {
  target.write(null);
}
