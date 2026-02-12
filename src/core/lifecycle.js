import { loadSnapshot, saveSnapshot } from '../store.js';
import { updateSnapshot } from './snapshot.js';

/**
 * Register a tab-close handler that shuts down the browser/context
 * when the last page is closed.
 *
 * Works for both Puppeteer and Playwright:
 *   - Puppeteer: listPagesFn = () => browser.pages()         (async)
 *   - Playwright: listPagesFn = () => context.pages()         (sync, returns array)
 *
 * @param {object} page - The main page to monitor
 * @param {Function} closeFn - async () => void — closes browser/context
 * @param {Function} listPagesFn - async () => Page[] — returns remaining open pages
 */
export function onTabClose(page, closeFn, listPagesFn) {
  page.on('close', async () => {
    try {
      const pages = await Promise.resolve(listPagesFn());
      if (pages.length === 0) {
        console.log('[sessionsnap] Tab closed. Shutting down...');
        await closeFn();
      }
    } catch {
      // Browser/context already closed
    }
  });
}

/**
 * Collect current session state and save an updated snapshot.
 *
 * @param {Function} collectFn - async () => { cookies, origins }
 * @param {string} profile - Profile name
 * @param {string} [message] - Log message suffix (e.g. "after replay")
 */
export async function updateAndSaveSnapshot(collectFn, profile, message = '') {
  try {
    const { cookies, origins } = await collectFn();
    const existing = await loadSnapshot(profile);
    const updated = updateSnapshot(existing, { cookies, origins });
    await saveSnapshot(profile, updated);
    console.log(`[sessionsnap] Session updated${message ? ` ${message}` : ''}.`);
  } catch {
    // Browser/context may be closed — ignore silently
  }
}

/**
 * Wait for network idle after page load (runner-agnostic).
 *
 * @param {object} page
 * @param {string} runner - 'puppeteer' or 'playwright'
 */
export async function waitForNetworkIdle(page, runner) {
  if (runner === 'puppeteer') {
    await page.waitForNetworkIdle({ idleTime: 1000, timeout: 15000 }).catch(() => {});
  } else {
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  }
}
