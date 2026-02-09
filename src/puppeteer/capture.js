import { ensureProfileDir, saveSnapshot, saveScreenshot, DEFAULT_VIEWPORT } from '../store.js';
import { waitForLoginComplete } from '../core/heuristics.js';
import { createSnapshot, normalizePuppeteerCookies } from '../core/snapshot.js';
import { setupRecorder } from '../core/recorder.js';

export async function capture(url, { profile, out, waitMinutes, record }) {
  const puppeteer = await import('puppeteer');
  const userDataDir = await ensureProfileDir(profile);

  console.log('[sessionsnap] Launching browser (Puppeteer)...');
  const browser = await puppeteer.default.launch({
    headless: false,
    userDataDir,
    defaultViewport: DEFAULT_VIEWPORT,
    args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
  });

  const page = (await browser.pages())[0] ?? await browser.newPage();

  let recorder = null;
  if (record) {
    recorder = await setupRecorder(page, 'puppeteer', userDataDir, 'capture');
  }

  console.log(`[sessionsnap] Navigating to: ${url}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  console.log('[sessionsnap] Please log in manually. Login completion will be detected automatically.');
  if (record) {
    console.log('[sessionsnap] Recording actions... (press Ctrl+C to stop early)');
  }

  const detected = await waitForLoginComplete(page, { runner: 'puppeteer', waitMinutes });

  if (detected) {
    console.log('[sessionsnap] Login detected! Capturing session...');
  }

  // Wait for all network requests to settle, then screenshot
  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 15000 }).catch(() => {});
  await saveScreenshot(page, profile, 'capture');

  if (recorder) {
    console.log(`[sessionsnap] Recorded ${recorder.count} actions → ${recorder.filePath}`);
  }

  // Capture cookies via CDP
  const client = await page.createCDPSession();
  const { cookies: cdpCookies } = await client.send('Network.getAllCookies');
  await client.detach();

  const cookies = normalizePuppeteerCookies(cdpCookies);
  const finalUrl = page.url();

  const snapshot = createSnapshot({
    runner: 'puppeteer',
    profile,
    startUrl: url,
    finalUrl,
    cookies,
    origins: [],
  });

  const filePath = await saveSnapshot(profile, snapshot);
  console.log(`[sessionsnap] Profile saved: ${filePath}`);

  await browser.close();
  return snapshot;
}
