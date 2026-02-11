import { ensureProfileDir, loadSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { replayActions } from '../core/replayer.js';
import { getChromeExecutable } from './browser.js';

export async function replay(actionsData, { profile, speed, headed, bail, visual }) {
  const puppeteer = await import('puppeteer-core');
  const userDataDir = await ensureProfileDir(profile);
  const executablePath = getChromeExecutable();

  // Verify snapshot exists
  await loadSnapshot(profile);

  const headless = headed === false;

  console.log('[sessionsnap] Launching browser for replay (Puppeteer)...');
  const browser = await puppeteer.default.launch({
    headless,
    executablePath,
    userDataDir,
    defaultViewport: DEFAULT_VIEWPORT,
    args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
  });

  const page = (await browser.pages())[0] ?? await browser.newPage();

  // Navigate to the starting URL from the first action
  const startUrl = actionsData[0]?.url;
  if (startUrl) {
    console.log(`[sessionsnap] Navigating to starting URL: ${startUrl}`);
    await page.goto(startUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForNetworkIdle({ idleTime: 1000, timeout: 10000 }).catch(() => {});
  }

  // Replay all actions
  const result = await replayActions(page, actionsData, { runner: 'puppeteer', speed, bail, visual });

  // Screenshot after replay
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 10000 }).catch(() => {});
  await saveScreenshot(page, profile, 'replay');

  console.log('[sessionsnap] Replay finished. Closing browser...');
  await browser.close();

  if (bail && result?.bailedAt) {
    process.exit(1);
  }
}
