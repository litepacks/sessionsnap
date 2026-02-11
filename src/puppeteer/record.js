import { ensureProfileDir, loadSnapshot, saveScreenshot, DEFAULT_VIEWPORT, saveRecordingMetadata } from '../store.js';
import { setupRecorder } from '../core/recorder.js';
import { getChromeExecutable } from './browser.js';

export async function record(url, { profile, recordName }) {
  const puppeteer = await import('puppeteer-core');
  const userDataDir = await ensureProfileDir(profile);
  let executablePath;
  try {
    executablePath = getChromeExecutable();
    console.log(`[sessionsnap] Using Chrome: ${executablePath}`);
  } catch (err) {
    console.error(`[sessionsnap] Error: ${err.message}`);
    throw err;
  }

  // Verify snapshot exists
  await loadSnapshot(profile);

  console.log('[sessionsnap] Launching browser (Puppeteer)...');
  let browser;
  try {
    browser = await puppeteer.default.launch({
      headless: false,
      executablePath,
      userDataDir,
      defaultViewport: DEFAULT_VIEWPORT,
      args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
    });
  } catch (err) {
    console.error(`[sessionsnap] Failed to launch browser: ${err.message}`);
    console.error(`[sessionsnap] Chrome path: ${executablePath}`);
    console.error(`[sessionsnap] Make sure Chrome is installed and the path is correct.`);
    throw err;
  }

  const page = (await browser.pages())[0] ?? await browser.newPage();

  const onStop = async (name, actions, filePath) => {
    const fileName = filePath.split('/').pop();
    await saveRecordingMetadata(profile, name, fileName, {
      actionCount: actions.length,
    });
  };

  const recorder = await setupRecorder(page, 'puppeteer', userDataDir, {
    autoStart: !!recordName,
    name: recordName || null,
    onStop,
  });

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  // Wait for all network requests to settle, then screenshot
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'record');

  if (recordName) {
    console.log(`[sessionsnap] Recording "${recordName}" started. Close browser or click Stop to finish.`);
  } else {
    console.log('[sessionsnap] Click "Start Recording" in the overlay to begin. Close browser when done.');
  }

  // Wait for browser close
  await new Promise((resolve) => {
    browser.on('disconnected', resolve);
  });

  console.log(`[sessionsnap] Recorded ${recorder.count} actions → ${recorder.filePath}`);
}
