import { loadSnapshot, saveScreenshot, saveRecordingMetadata, saveSchema } from '../store.js';
import { setupRecorder } from '../core/recorder.js';
import { injectToolbar } from '../core/toolbar.js';
import { collectPuppeteerState } from '../core/snapshot.js';
import { onTabClose, updateAndSaveSnapshot, waitForNetworkIdle } from '../core/lifecycle.js';
import { launchBrowser } from './browser.js';
import { extractSchema } from '../core/schema.js';

export async function record(url, { profile, recordName, fullscreen }) {
  // Verify snapshot exists
  await loadSnapshot(profile);

  const { browser, page, userDataDir } = await launchBrowser(profile, { fullscreen });

  // Inject QA toolbar (screenshot + annotation) before recorder
  await injectToolbar(page, 'puppeteer', profile);

  const onStop = async (name, actions, filePath) => {
    const fileName = filePath.split('/').pop();
    await saveRecordingMetadata(profile, name, fileName, {
      actionCount: actions.length,
    });
    // Auto-extract schema for parametric replay
    try {
      const schema = extractSchema(actions, name);
      if (schema.fields.length > 0) {
        await saveSchema(profile, name, schema);
        console.log(`[sessionsnap] 📋 Auto-extracted schema: ${schema.fields.length} field(s)`);
      }
    } catch (err) {
      console.log(`[sessionsnap] Schema extraction skipped: ${err.message}`);
    }
  };

  const recorder = await setupRecorder(page, 'puppeteer', userDataDir, {
    autoStart: !!recordName,
    name: recordName || null,
    onStop,
    profile,
  });

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  await waitForNetworkIdle(page, 'puppeteer');
  await saveScreenshot(page, profile, 'record');

  if (recordName) {
    console.log(`[sessionsnap] Recording "${recordName}" started. Close browser or click Stop to finish.`);
  } else {
    console.log('[sessionsnap] Click "Start Recording" in the overlay to begin. Close browser when done.');
  }

  // Shut down when last tab is closed
  onTabClose(page, () => browser.close(), () => browser.pages());

  // Wait for either: browser disconnect OR recording stop
  const disconnectPromise = new Promise((resolve) => {
    browser.on('disconnected', () => resolve({ disconnected: true }));
  });

  const result = await Promise.race([
    recorder.waitForStop(),
    disconnectPromise,
  ]);

  if (result?.cancelled && result?.reason === 'resize') {
    console.error('[sessionsnap] Recording was cancelled due to window resize.');
    console.error('[sessionsnap] Closing browser...');
    try { await browser.close(); } catch { /* already closed */ }
    process.exit(1);
  }

  if (result?.disconnected) {
    console.log('[sessionsnap] Browser closed. Exiting.');
    process.exit(0);
  }

  await updateAndSaveSnapshot(() => collectPuppeteerState(page), profile);

  console.log(`[sessionsnap] Recorded ${recorder.count} actions → ${recorder.filePath}`);
}
