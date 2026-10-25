// Electron main for the WebRTC probe. Launched by run.mjs, never directly:
// the bundle it loads has to be built first.
const { app, BrowserWindow, session, desktopCapturer } = require('electron');
const path = require('path');

// The probe attaches remote streams to <audio> elements (Chromium only runs the
// remote audio pipeline for an attached stream) and there is no user gesture here.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    // A hidden window still needs live timers: the probe's canvas source and its
    // measurement windows are both setInterval/setTimeout driven.
    webPreferences: { backgroundThrottling: false, contextIsolation: true, sandbox: false },
  });
  win.webContents.on('console-message', (e) => {
    if (e && e.message && !e.message.includes('Electron Security Warning')) {
      console.error('[page]', e.message);
    }
  });
  // The codec checks hold a screen capture because Chromium reports encoder stats only to a page that is capturing.
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((s) => cb({ video: s[0] }));
  });
  // --quick shortens both measurement windows; the probe reads them off the URL.
  const search = process.env.PROBE_QUICK ? 'ramp=2000&measure=2500' : '';
  await win.loadFile(path.join(__dirname, 'probe.html'), { search });
  try {
    const checks = await win.webContents.executeJavaScript('runProbe()', true);
    console.log(JSON.stringify(checks));
  } catch (err) {
    console.error('PROBE FAILED:', (err && err.message) || String(err));
    process.exitCode = 1;
  }
  app.quit();
});
