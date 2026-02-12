import { loadSnapshot } from '../store.js';
import { runDoctorChecks } from '../core/doctor.js';
import { launchBrowser } from './browser.js';

export async function doctor({ profile, url }) {
  const snapshot = await loadSnapshot(profile);
  const { browser, page } = await launchBrowser(profile, { headless: true });

  try {
    const result = await runDoctorChecks(page, 'puppeteer', snapshot, { url });
    return result;
  } finally {
    await browser.close();
  }
}
