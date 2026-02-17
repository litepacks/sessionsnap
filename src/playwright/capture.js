import { saveSnapshot, saveScreenshot } from '../store.js';
import { waitForLoginComplete } from '../core/heuristics.js';
import { createSnapshot, normalizePlaywrightState } from '../core/snapshot.js';
import { waitForNetworkIdle } from '../core/lifecycle.js';
import { launchContext } from './browser.js';

export async function capture(url, { profile, out, waitMinutes, targetPattern, fullscreen }) {
  const { context, page } = await launchContext(profile, { fullscreen });

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  if (targetPattern) {
    console.log(`[sessionsnap] Please log in manually. Waiting for URL matching pattern: ${targetPattern}`);
  } else {
    console.log('[sessionsnap] Please log in manually. Login completion will be detected automatically.');
  }

  const detected = await waitForLoginComplete(page, { runner: 'playwright', waitMinutes, targetPattern });

  if (detected) {
    console.log('[sessionsnap] Login detected! Capturing session...');
  }

  await waitForNetworkIdle(page, 'playwright');
  await saveScreenshot(page, profile, 'capture');

  const storageState = await context.storageState();
  const { cookies, origins } = normalizePlaywrightState(storageState);
  const finalUrl = page.url();

  const snapshot = createSnapshot({
    runner: 'playwright',
    profile,
    startUrl: url,
    finalUrl,
    cookies,
    origins,
    fullscreen,
  });

  const filePath = await saveSnapshot(profile, snapshot);
  console.log(`[sessionsnap] Profile saved: ${filePath}`);

  await context.close();
  return snapshot;
}
