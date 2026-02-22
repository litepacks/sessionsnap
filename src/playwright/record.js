import { loadSnapshot, saveScreenshot, saveRecordingMetadata, saveSchema } from '../store.js';
import { setupRecorder } from '../core/recorder.js';
import { injectToolbar } from '../core/toolbar.js';
import { collectPlaywrightState } from '../core/snapshot.js';
import { onTabClose, updateAndSaveSnapshot, waitForNetworkIdle } from '../core/lifecycle.js';
import { launchContext } from './browser.js';
import { extractSchema } from '../core/schema.js';

export async function record(url, { profile, recordName, fullscreen }) {
  // Verify snapshot exists
  await loadSnapshot(profile);

  const { context, page, userDataDir } = await launchContext(profile, { fullscreen });

  // Inject QA toolbar (screenshot + annotation) before recorder
  await injectToolbar(page, 'playwright', profile);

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

  const recorder = await setupRecorder(page, 'playwright', userDataDir, {
    autoStart: !!recordName,
    name: recordName || null,
    onStop,
    profile,
  });

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  await waitForNetworkIdle(page, 'playwright');
  await saveScreenshot(page, profile, 'record');

  if (recordName) {
    console.log(`[sessionsnap] Recording "${recordName}" started. Close browser or click Stop to finish.`);
  } else {
    console.log('[sessionsnap] Click "Start Recording" in the overlay to begin. Close browser when done.');
  }

  // Shut down when last tab is closed
  onTabClose(page, () => context.close(), () => context.pages());

  // Wait for either: context close OR recording stop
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

  if (result?.disconnected) {
    console.log('[sessionsnap] Browser closed. Exiting.');
    process.exit(0);
  }

  await updateAndSaveSnapshot(() => collectPlaywrightState(context), profile);

  console.log(`[sessionsnap] Recorded ${recorder.count} actions → ${recorder.filePath}`);
}
