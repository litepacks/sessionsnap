import { ensureProfileDir, loadSnapshot, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT, saveRecordingMetadata } from '../store.js';
import { setupRecorder } from '../core/recorder.js';
import { collectPlaywrightState, updateSnapshot } from '../core/snapshot.js';

export async function record(url, { profile, recordName }) {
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

  const onStop = async (name, actions, filePath) => {
    const fileName = filePath.split('/').pop();
    await saveRecordingMetadata(profile, name, fileName, {
      actionCount: actions.length,
    });
  };

  const recorder = await setupRecorder(page, 'playwright', userDataDir, {
    autoStart: !!recordName,
    name: recordName || null,
    onStop,
  });

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  // Wait for all network requests to settle, then screenshot
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'record');

  if (recordName) {
    console.log(`[sessionsnap] Recording "${recordName}" started. Close browser or click Stop to finish.`);
  } else {
    console.log('[sessionsnap] Click "Start Recording" in the overlay to begin. Close browser when done.');
  }

  // Wait for either: context close OR recording stop (including resize cancel)
  const closePromise = new Promise((resolve) => {
    context.on('close', () => resolve({ disconnected: true }));
  });

  const result = await Promise.race([
    recorder.waitForStop(),
    closePromise,
  ]);

  if (result?.cancelled && result?.reason === 'resize') {
    console.error('[sessionsnap] Recording was cancelled due to window resize.');
    console.error('[sessionsnap] Closing browser...');
    try { await context.close(); } catch { /* already closed */ }
    process.exit(1);
  }

  // Update session snapshot (cookies + localStorage)
  try {
    const { cookies, origins } = await collectPlaywrightState(context);
    const existing = await loadSnapshot(profile);
    const updated = updateSnapshot(existing, { cookies, origins });
    await saveSnapshot(profile, updated);
    console.log('[sessionsnap] Session updated.');
  } catch {
    // Context may be closed already
  }

  if (!result?.disconnected) {
    console.log(`[sessionsnap] Recorded ${recorder.count} actions → ${recorder.filePath}`);
  }
}
