import { ensureProfileDir, loadSnapshot, DEFAULT_VIEWPORT } from '../store.js';
import { runDoctorChecks } from '../core/doctor.js';
import { getChromeExecutable } from './browser.js';

export async function doctor({ profile, url }) {
  const puppeteer = await import('puppeteer-core');
  const userDataDir = await ensureProfileDir(profile);
  let executablePath;
  try {
    executablePath = getChromeExecutable();
  } catch (err) {
    console.error(`[sessionsnap] Error: ${err.message}`);
    throw err;
  }

  const snapshot = await loadSnapshot(profile);

  console.log('[sessionsnap] Launching headless browser for health check (Puppeteer)...');
  let browser;
  try {
    browser = await puppeteer.default.launch({
      headless: true,
      executablePath,
      userDataDir,
      defaultViewport: DEFAULT_VIEWPORT,
      args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
    });
  } catch (err) {
    console.error(`[sessionsnap] Failed to launch browser: ${err.message}`);
    console.error(`[sessionsnap] Chrome path: ${executablePath}`);
    throw err;
  }

  const page = (await browser.pages())[0] ?? await browser.newPage();

  try {
    const result = await runDoctorChecks(page, 'puppeteer', snapshot, { url });
    return result;
  } finally {
    await browser.close();
  }
}
