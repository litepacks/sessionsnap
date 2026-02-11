import { ensureProfileDir, loadSnapshot, DEFAULT_VIEWPORT } from '../store.js';
import { runDoctorChecks } from '../core/doctor.js';

export async function doctor({ profile, url }) {
  const { chromium } = await import('playwright');
  const userDataDir = await ensureProfileDir(profile);

  const snapshot = await loadSnapshot(profile);

  console.log('[sessionsnap] Launching headless browser for health check (Playwright)...');
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: true,
    viewport: DEFAULT_VIEWPORT,
    args: [`--window-size=${DEFAULT_VIEWPORT.width},${DEFAULT_VIEWPORT.height}`],
  });

  const page = context.pages()[0] ?? await context.newPage();

  try {
    const result = await runDoctorChecks(page, 'playwright', snapshot, { url });
    return result;
  } finally {
    await context.close();
  }
}
