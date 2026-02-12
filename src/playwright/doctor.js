import { loadSnapshot } from '../store.js';
import { runDoctorChecks } from '../core/doctor.js';
import { launchContext } from './browser.js';

export async function doctor({ profile, url }) {
  const snapshot = await loadSnapshot(profile);
  const { context, page } = await launchContext(profile, { headless: true });

  try {
    const result = await runDoctorChecks(page, 'playwright', snapshot, { url });
    return result;
  } finally {
    await context.close();
  }
}
