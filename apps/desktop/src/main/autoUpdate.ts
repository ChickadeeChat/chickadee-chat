import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { app } from 'electron';
import { handleInvoke } from './ipcHandle';
import { showNotification } from './notifications';
import { autoUpdater } from 'electron-updater';
import type { UpdateSnapshot } from '../ipc/channels';
import { getMainWindow, pushToRenderer } from './mainWindow';
import { getSettings } from './settings';
import { updateFeedUrl } from './config';

/** There is no "installed app" for the portable .exe to replace. electron-builder sets this env var for portable launches. */
function isPortable(): boolean {
  return Boolean(process.env['PORTABLE_EXECUTABLE_FILE']);
}

const STARTUP_CHECK_DELAY_MS = 10_000;
const RECHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

// Distinguishes a user-clicked "Check for Updates" (Settings/About) from the
// silent background checks; only the manual path gets "you're up to date" /
// error feedback; a silent check that finds nothing stays silent.
let manualCheckPending = false;
// Once a check has found something, further background polls are pointless
// (and would otherwise re-fire 'update-available' while the user is mid-flow).
let updateFound = false;
// Kept for a renderer that loads later: the polls above stop, so nothing would tell it again.
let found: UpdateSnapshot | null = null;

// Host-only with no window: nobody is there to click Download or Restart & Update.
const unattended = (): boolean => getSettings().hostOnly && !getMainWindow();

function startDownload(): void {
  if (found) found = { ...found, status: 'downloading' };
  // A failure also arrives as 'error' (electron-updater dispatches it before rejecting), which tells the card.
  autoUpdater.downloadUpdate().catch((err: unknown) => {
    console.error('autoUpdater: downloadUpdate failed', err);
  });
}

// Silent, or the assisted installer shows its progress and Finish pages and ignores --force-run.
function installUpdate(): void {
  autoUpdater.quitAndInstall(true, true);
}

/** A window that closed after the update was found never answers its card, so this carries it on. */
export function resumeUnattendedUpdate(): void {
  if (!unattended()) return;
  if (found?.status === 'available') startDownload();
  else if (found?.status === 'downloaded') installUpdate();
}

function checkForUpdates(): void {
  if (updateFound) return;
  autoUpdater.checkForUpdates().catch((err: unknown) => {
    console.error('autoUpdater: checkForUpdates failed', err);
  });
}

export function configureAutoUpdate(): void {
  // In every build, so the renderer's ask on mount never meets "No handler registered".
  handleInvoke('chickadee:update-state', () => found);
  if (!app.isPackaged || isPortable() || !updateFeedUrl()) return;

  // Prompt-before-download: never pull an update over the user's connection
  // without them asking for it first (see chickadee:update-available below).
  autoUpdater.autoDownload = false;
  // Falls back to installing on quit if the user downloads but never clicks
  // "Restart & Update": the update still lands next time the app closes.
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    if (manualCheckPending) pushToRenderer('chickadee:update-checking');
  });
  autoUpdater.on('update-available', (info) => {
    updateFound = true;
    // releaseNotes is the CHANGELOG section electron-builder embedded in
    // latest.yml (releaseInfo.releaseNotesFile). It is typed
    // string | ReleaseNoteInfo[] | null: the array shape only appears under
    // autoUpdater.fullChangelog, which stays OFF deliberately: turning it on
    // makes electron-updater ignore our latest.yml notes and scrape the releases
    // Atom feed instead, whose <content> is rendered HTML and would need a
    // second, tag-stripping parser. Narrowed here so only the format
    // parseChangelog() reads can ever reach the renderer.
    found = {
      status: 'available',
      version: info.version,
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : null,
    };
    pushToRenderer('chickadee:update-available', { version: found.version, releaseNotes: found.releaseNotes });
    manualCheckPending = false;
    if (unattended()) startDownload();
  });
  autoUpdater.on('update-not-available', () => {
    if (manualCheckPending) pushToRenderer('chickadee:update-not-available');
    manualCheckPending = false;
  });
  autoUpdater.on('error', (err) => {
    console.error('autoUpdater error', err);
    // A failed download too, whatever started it: its card would otherwise sit on "downloading" with no way out.
    const downloading = found?.status === 'downloading';
    if (manualCheckPending || downloading) pushToRenderer('chickadee:update-error', err.message);
    if (found && downloading) found = { ...found, status: 'available' };
    manualCheckPending = false;
    // Else the poll stays stopped and a failed unattended download is never retried.
    if (unattended()) updateFound = false;
  });
  autoUpdater.on('download-progress', (progress) => {
    pushToRenderer('chickadee:update-download-progress', { percent: progress.percent });
  });
  autoUpdater.on('update-downloaded', (info) => {
    if (found) found = { ...found, status: 'downloaded' };
    pushToRenderer('chickadee:update-downloaded', { version: info.version });
    if (unattended()) installUpdate();
  });

  handleInvoke('chickadee:check-for-updates', () => {
    // Bypasses the updateFound guard: a manual click must always re-run, even
    // if a background check already found (and the user dismissed) this same
    // update, so "Check for Updates" in About never silently does nothing.
    manualCheckPending = true;
    autoUpdater.checkForUpdates().catch((err: unknown) => {
      console.error('autoUpdater: checkForUpdates failed', err);
    });
  });
  handleInvoke('chickadee:download-update', () => {
    startDownload();
  });
  handleInvoke('chickadee:install-update', async () => {
    const toast = showNotification({ id: 'update', title: 'Updating Chickadee Chat', body: 'It reopens on its own when done.' });
    // A shown toast outlives the app and covers the installer's windowless gap; quitting first can drop it.
    await Promise.race([once(toast, 'show'), once(toast, 'failed'), delay(1000)]);
    installUpdate();
  });

  setTimeout(checkForUpdates, STARTUP_CHECK_DELAY_MS);
  setInterval(checkForUpdates, RECHECK_INTERVAL_MS);
}
