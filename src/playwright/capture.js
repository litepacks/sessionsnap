import { ensureProfileDir, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { waitForLoginComplete } from '../core/heuristics.js';
import { createSnapshot, normalizePlaywrightState } from '../core/snapshot.js';

export async function capture(url, { profile, out, waitMinutes, targetPattern }) {
  const { chromium } = await import('playwright');
  const userDataDir = await ensureProfileDir(profile);

  console.log('[sessionsnap] Launching browser (Playwright)...');
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: DEFAULT_VIEWPORT,
    args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
  });

  const page = context.pages()[0] ?? await context.newPage();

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

  // Wait for all network requests to settle, then screenshot
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'capture');

  // Export storageState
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
  });

  const filePath = await saveSnapshot(profile, snapshot);
  console.log(`[sessionsnap] Profile saved: ${filePath}`);

  await context.close();
  return snapshot;
}
