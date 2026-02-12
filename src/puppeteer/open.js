import { ensureProfileDir, loadSnapshot, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { collectPuppeteerState, updateSnapshot, startPeriodicSnapshotSave } from '../core/snapshot.js';
import { getChromeExecutable } from './browser.js';

export async function open(url, { profile }) {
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

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  console.log('[sessionsnap] Browser is open. Session will be updated periodically and on close.');

  // Wait for all network requests to settle, then screenshot
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'open');

  // Start periodic snapshot save (cookies + localStorage) every 30s
  const saver = startPeriodicSnapshotSave(
    () => collectPuppeteerState(page),
    profile,
    loadSnapshot,
    saveSnapshot,
    30000,
  );

  // Wait for browser close
  await new Promise((resolve) => {
    browser.on('disconnected', resolve);
  });

  // Stop periodic saver
  saver.stop();

  // Final save attempt (browser may already be closed)
  try {
    const { cookies, origins } = await collectPuppeteerState(page);
    const existing = await loadSnapshot(profile);
    const updated = updateSnapshot(existing, { cookies, origins });
    await saveSnapshot(profile, updated);
    console.log('[sessionsnap] Session updated (final save).');
  } catch {
    // Browser already closed — periodic saves have the latest state
    console.log('[sessionsnap] Session was kept up-to-date via periodic saves.');
  }
}
