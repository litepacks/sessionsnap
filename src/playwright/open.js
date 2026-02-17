import { loadSnapshot, saveSnapshot, saveScreenshot } from '../store.js';
import { collectPlaywrightState, startPeriodicSnapshotSave } from '../core/snapshot.js';
import { onTabClose, updateAndSaveSnapshot, waitForNetworkIdle } from '../core/lifecycle.js';
import { injectToolbar } from '../core/toolbar.js';
import { launchContext } from './browser.js';

export async function open(url, { profile, fullscreen }) {
  // Verify snapshot exists
  await loadSnapshot(profile);

  const { context, page } = await launchContext(profile, { fullscreen });

  // Inject QA toolbar (screenshot + annotation)
  await injectToolbar(page, 'playwright', profile);

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  console.log('[sessionsnap] Browser is open. Session will be updated periodically and on close.');

  await waitForNetworkIdle(page, 'playwright');
  await saveScreenshot(page, profile, 'open');

  // Periodic snapshot save every 30s
  const saver = startPeriodicSnapshotSave(
    () => collectPlaywrightState(context),
    profile, loadSnapshot, saveSnapshot, 30000,
  );

  // Shut down when last tab is closed
  onTabClose(page, () => context.close(), () => context.pages());

  // Wait for context close
  await new Promise((resolve) => context.on('close', resolve));

  saver.stop();

  // Final save
  await updateAndSaveSnapshot(
    () => collectPlaywrightState(context), profile, '(final save)',
  );
}
