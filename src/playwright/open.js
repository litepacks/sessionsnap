import { ensureProfileDir, loadSnapshot, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { normalizePlaywrightState, updateSnapshot } from '../core/snapshot.js';
import { setupRecorder } from '../core/recorder.js';

export async function open(url, { profile, record }) {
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

  let recorder = null;
  if (record) {
    recorder = await setupRecorder(page, 'playwright', userDataDir, 'open');
  }

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  console.log('[sessionsnap] Browser is open. Session will be updated when you close it.');
  if (record) {
    console.log('[sessionsnap] Recording actions... (close browser or press Ctrl+C to stop)');
  }

  // Wait for all network requests to settle, then screenshot
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'open');

  // Wait for context close (or Ctrl+C — actions are already on disk)
  await new Promise((resolve) => {
    context.on('close', resolve);
  });

  if (recorder) {
    console.log(`[sessionsnap] Recorded ${recorder.count} actions → ${recorder.filePath}`);
  }

  // Update session snapshot
  try {
    const existing = await loadSnapshot(profile);
    let cookies = existing.cookies;
    let origins = existing.origins;
    try {
      const storageState = await context.storageState();
      const normalized = normalizePlaywrightState(storageState);
      cookies = normalized.cookies;
      origins = normalized.origins;
    } catch {
      // Context already closed
    }
    const updated = updateSnapshot(existing, { cookies, origins });
    await saveSnapshot(profile, updated);
    console.log('[sessionsnap] Session updated.');
  } catch (err) {
    console.log('[sessionsnap] Error updating session:', err.message);
  }
}
