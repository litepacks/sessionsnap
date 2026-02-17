import { ensureProfileDir, DEFAULT_VIEWPORT } from '../store.js';
import { getChromeArgs } from '../puppeteer/browser.js';

/**
 * Launch a Playwright persistent browser context with the given profile.
 * Handles context creation and first-page retrieval.
 *
 * @param {string} profile - Profile name
 * @param {{ headless?: boolean, fullscreen?: boolean }} [opts]
 * @returns {Promise<{ context: object, page: object, userDataDir: string }>}
 */
export async function launchContext(profile, opts = {}) {
  const { chromium } = await import('playwright');
  const userDataDir = await ensureProfileDir(profile);
  const headless = opts.headless ?? false;
  const fullscreen = opts.fullscreen ?? false;

  console.log(`[sessionsnap] Launching browser (Playwright${headless ? ', headless' : ''}${fullscreen ? ', fullscreen' : ''})...`);
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless,
    viewport: fullscreen ? null : DEFAULT_VIEWPORT,
    args: getChromeArgs(DEFAULT_VIEWPORT, { fullscreen }),
  });

  const page = context.pages()[0] ?? await context.newPage();
  return { context, page, userDataDir };
}
