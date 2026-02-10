import { ensureProfileDir, loadSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { replayActions } from '../core/replayer.js';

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
    await page.goto(startUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  }

  // Replay all actions
  const result = await replayActions(page, actionsData, { runner: 'playwright', speed, bail, visual });

  // Screenshot after replay
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await saveScreenshot(page, profile, 'replay');

  console.log('[sessionsnap] Replay finished. Closing browser...');
  await context.close();

  if (bail && result?.bailedAt) {
    process.exit(1);
  }
}
