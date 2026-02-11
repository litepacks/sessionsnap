import { ensureProfileDir, loadSnapshot, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { normalizePuppeteerCookies, updateSnapshot } from '../core/snapshot.js';
import { setupRecorder } from '../core/recorder.js';
import { getChromeExecutable } from './browser.js';

export async function open(url, { profile, record }) {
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

  let recorder = null;
  if (record) {
    recorder = await setupRecorder(page, 'puppeteer', userDataDir, 'open');
  }

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  console.log('[sessionsnap] Browser is open. Session will be updated when you close it.');
  if (record) {
    console.log('[sessionsnap] Recording actions... (close browser or press Ctrl+C to stop)');
  }

  // Wait for all network requests to settle, then screenshot
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'open');

  // Wait for browser close (or Ctrl+C — actions are already on disk)
  await new Promise((resolve) => {
    browser.on('disconnected', resolve);
  });

  if (recorder) {
    console.log(`[sessionsnap] Recorded ${recorder.count} actions → ${recorder.filePath}`);
  }

  // Update session snapshot
  try {
    const existing = await loadSnapshot(profile);
    let cookies = existing.cookies;
    try {
      const client = await page.createCDPSession();
      const { cookies: cdpCookies } = await client.send('Network.getAllCookies');
      await client.detach();
      cookies = normalizePuppeteerCookies(cdpCookies);
    } catch {
      // Browser already closed
    }
    const updated = updateSnapshot(existing, { cookies });
    await saveSnapshot(profile, updated);
    console.log('[sessionsnap] Session updated.');
  } catch (err) {
    console.log('[sessionsnap] Error updating session:', err.message);
  }
}
