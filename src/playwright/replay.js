import { ensureProfileDir, loadSnapshot, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { replayActions } from '../core/replayer.js';
import { collectPlaywrightState, updateSnapshot } from '../core/snapshot.js';

export async function replay(actionsData, { profile, speed, headed, bail, visual }) {
  const { chromium } = await import('playwright');
  const userDataDir = await ensureProfileDir(profile);

  // Verify snapshot exists
  await loadSnapshot(profile);

  const headless = headed === false;

  console.log('[sessionsnap] Launching browser for replay (Playwright)...');
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless,
    viewport: DEFAULT_VIEWPORT,
    args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
  });

  const page = context.pages()[0] ?? await context.newPage();

  // Navigate to the starting URL from the first action
  const startUrl = actionsData[0]?.url;
  if (startUrl) {
    console.log(`[sessionsnap] Navigating to starting URL: ${startUrl}`);
    try {
      // Wait for page to fully load
      await page.goto(startUrl, { waitUntil: 'networkidle', timeout: 30000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
    } catch (err) {
      console.log(`[sessionsnap] Initial navigation timeout, trying domcontentloaded...`);
      // Fallback to domcontentloaded if networkidle times out
      await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 10000 });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    }
  } else {
    // If no start URL, wait for page to be ready
    await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
  }

  // Replay all actions
  const result = await replayActions(page, actionsData, { runner: 'playwright', speed, bail, visual });

  // Screenshot after replay
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await saveScreenshot(page, profile, 'replay');

  // Update session snapshot (cookies + localStorage) after replay
  try {
    const { cookies, origins } = await collectPlaywrightState(context);
    const existing = await loadSnapshot(profile);
    const updated = updateSnapshot(existing, { cookies, origins });
    await saveSnapshot(profile, updated);
    console.log('[sessionsnap] Session updated after replay.');
  } catch {
    // Context may be closed
  }

  console.log('[sessionsnap] Replay finished. Closing browser...');
  await context.close();

  if (bail && result?.bailedAt) {
    process.exit(1);
  }
}
