import { loadSnapshot, saveScreenshot } from '../store.js';
import { replayActions } from '../core/replayer.js';
import { collectPlaywrightState } from '../core/snapshot.js';
import { updateAndSaveSnapshot, waitForNetworkIdle } from '../core/lifecycle.js';
import { launchContext } from './browser.js';

export async function replay(actionsData, { profile, speed, headed, bail, visual, mockValues }) {
  // Verify snapshot exists
  await loadSnapshot(profile);

  const headless = headed === false;
  const { context, page } = await launchContext(profile, { headless });

  // Navigate to the starting URL from the first action
  const startUrl = actionsData[0]?.url;
  if (startUrl) {
    console.log(`[sessionsnap] Navigating to starting URL: ${startUrl}`);
    try {
      await page.goto(startUrl, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
    } catch {
      console.log(`[sessionsnap] Initial navigation timeout, trying domcontentloaded...`);
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    }
  } else {
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
  }

  const result = await replayActions(page, actionsData, { runner: 'playwright', speed, bail, visual, mockValues });

  await waitForNetworkIdle(page, 'playwright');
  await saveScreenshot(page, profile, 'replay');

  await updateAndSaveSnapshot(() => collectPlaywrightState(context), profile, 'after replay');

  console.log('[sessionsnap] Replay finished. Closing browser...');
  await context.close();

  if (bail && result?.bailedAt) {
    process.exit(1);
  }
}
