import { ensureProfileDir, loadSnapshot, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { collectPlaywrightState, updateSnapshot, startPeriodicSnapshotSave } from '../core/snapshot.js';

export async function open(url, { profile }) {
  const { chromium } = await import('playwright');
  const userDataDir = await ensureProfileDir(profile);

  // Verify snapshot exists
  await loadSnapshot(profile);

  console.log('[sessionsnap] Launching browser (Playwright)...');
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: DEFAULT_VIEWPORT,
    args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
  });

  const page = context.pages()[0] ?? await context.newPage();

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  console.log('[sessionsnap] Browser is open. Session will be updated periodically and on close.');

  // Wait for all network requests to settle, then screenshot
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'open');

  // Start periodic snapshot save (cookies + localStorage) every 30s
  const saver = startPeriodicSnapshotSave(
    () => collectPlaywrightState(context),
    profile,
    loadSnapshot,
    saveSnapshot,
    30000,
  );

  // Wait for context close
  await new Promise((resolve) => {
    context.on('close', resolve);
  });

  // Stop periodic saver
  saver.stop();

  // Final save attempt (context may already be closed)
  try {
    const { cookies, origins } = await collectPlaywrightState(context);
    const existing = await loadSnapshot(profile);
    const updated = updateSnapshot(existing, { cookies, origins });
    await saveSnapshot(profile, updated);
    console.log('[sessionsnap] Session updated (final save).');
  } catch {
    // Context already closed — periodic saves have the latest state
    console.log('[sessionsnap] Session was kept up-to-date via periodic saves.');
  }
}
