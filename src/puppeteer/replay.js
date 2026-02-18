import { loadSnapshot, saveScreenshot } from '../store.js';
import { replayActions } from '../core/replayer.js';
import { collectPuppeteerState } from '../core/snapshot.js';
import { updateAndSaveSnapshot, waitForNetworkIdle } from '../core/lifecycle.js';
import { launchBrowser } from './browser.js';

export async function replay(actionsData, { profile, speed, headed, bail, visual, mockValues }) {
  // Verify snapshot exists
  await loadSnapshot(profile);

  const headless = headed === false;
  const { browser, page } = await launchBrowser(profile, { headless });

  // Navigate to the starting URL from the first action
  const startUrl = actionsData[0]?.url;
  if (startUrl) {
    console.log(`[sessionsnap] Navigating to starting URL: ${startUrl}`);
    try {
      await page.goto(startUrl, { waitUntil: 'networkidle0', timeout: 30000 });
      await page.waitForFunction(() => document.readyState === 'complete', { timeout: 5000 }).catch(() => {});
    } catch {
      console.log(`[sessionsnap] Initial navigation timeout, trying domcontentloaded...`);
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 10000 }).catch(() => {});
    }
  } else {
    await page.waitForFunction(() => document.readyState === 'complete', { timeout: 5000 }).catch(() => {});
  }

  const result = await replayActions(page, actionsData, { runner: 'puppeteer', speed, bail, visual, mockValues });

  await waitForNetworkIdle(page, 'puppeteer');
  await saveScreenshot(page, profile, 'replay');

  await updateAndSaveSnapshot(() => collectPuppeteerState(page), profile, 'after replay');

  console.log('[sessionsnap] Replay finished. Closing browser...');
  await browser.close();

  if (bail && result?.bailedAt) {
    process.exit(1);
  }
}
