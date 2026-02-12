import { ensureProfileDir, loadSnapshot, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { replayActions } from '../core/replayer.js';
import { collectPuppeteerState, updateSnapshot } from '../core/snapshot.js';
import { getChromeExecutable } from './browser.js';

export async function replay(actionsData, { profile, speed, headed, bail, visual }) {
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

  const headless = headed === false;

  console.log('[sessionsnap] Launching browser for replay (Puppeteer)...');
  let browser;
  try {
    browser = await puppeteer.default.launch({
      headless,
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

  // Navigate to the starting URL from the first action
  const startUrl = actionsData[0]?.url;
  if (startUrl) {
    console.log(`[sessionsnap] Navigating to starting URL: ${startUrl}`);
    try {
      // Wait for page to fully load
      await page.goto(startUrl, { waitUntil: 'networkidle0', timeout: 30000 });
      // Additional wait to ensure page is ready
      await page.waitForFunction(() => document.readyState === 'complete', { timeout: 5000 }).catch(() => {});
    } catch (err) {
      console.log(`[sessionsnap] Initial navigation timeout, trying domcontentloaded...`);
      // Fallback to domcontentloaded if networkidle times out
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 10000 }).catch(() => {});
    }
  } else {
    // If no start URL, wait for page to be ready
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 5000 }).catch(() => {});
  }

  // Replay all actions
  const result = await replayActions(page, actionsData, { runner: 'puppeteer', speed, bail, visual });

  // Screenshot after replay
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 10000 }).catch(() => {});
  await saveScreenshot(page, profile, 'replay');

  // Update session snapshot (cookies + localStorage) after replay
  try {
    const { cookies, origins } = await collectPuppeteerState(page);
    const existing = await loadSnapshot(profile);
    const updated = updateSnapshot(existing, { cookies, origins });
    await saveSnapshot(profile, updated);
    console.log('[sessionsnap] Session updated after replay.');
  } catch {
    // Page may be closed
  }

  console.log('[sessionsnap] Replay finished. Closing browser...');
  await browser.close();

  if (bail && result?.bailedAt) {
    process.exit(1);
  }
}
