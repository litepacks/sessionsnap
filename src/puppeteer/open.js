import { loadSnapshot, saveSnapshot, saveScreenshot } from '../store.js';
import { collectPuppeteerState, startPeriodicSnapshotSave } from '../core/snapshot.js';
import { onTabClose, updateAndSaveSnapshot, waitForNetworkIdle } from '../core/lifecycle.js';
import { injectToolbar } from '../core/toolbar.js';
import { launchBrowser } from './browser.js';

export async function open(url, { profile, fullscreen }) {
  // Verify snapshot exists
  await loadSnapshot(profile);

  const { browser, page } = await launchBrowser(profile, { fullscreen });

  // Inject QA toolbar (screenshot + annotation)
  await injectToolbar(page, 'puppeteer', profile);

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  console.log('[sessionsnap] Browser is open. Session will be updated periodically and on close.');

  await waitForNetworkIdle(page, 'puppeteer');
  await saveScreenshot(page, profile, 'open');

  // Periodic snapshot save every 30s
  const saver = startPeriodicSnapshotSave(
    () => collectPuppeteerState(page),
    profile, loadSnapshot, saveSnapshot, 30000,
  );

  // Shut down when last tab is closed
  onTabClose(page, () => browser.close(), () => browser.pages());

  // Wait for browser disconnect
  await new Promise((resolve) => browser.on('disconnected', resolve));

  saver.stop();

  // Final save
  await updateAndSaveSnapshot(
    () => collectPuppeteerState(page), profile, '(final save)',
  );
}
