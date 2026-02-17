export function createSnapshot({ runner, profile, startUrl, finalUrl, cookies, origins, fullscreen }) {
  return {
    meta: {
      runner,
      profile,
      capturedAt: new Date().toISOString(),
      startUrl,
      finalUrl,
      fullscreen: fullscreen || false,
    },
    cookies: cookies ?? [],
    origins: origins ?? [],
  };
}

export function updateSnapshot(existing, { cookies, origins }) {
  return {
    ...existing,
    meta: {
      ...existing.meta,
      updatedAt: new Date().toISOString(),
    },
    cookies: cookies ?? existing.cookies,
    origins: origins ?? existing.origins,
  };
}

export function normalizePuppeteerCookies(cdpCookies) {
  return cdpCookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite ?? 'None',
  }));
}

export function normalizePlaywrightState(storageState) {
  const cookies = (storageState.cookies ?? []).map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite ?? 'None',
  }));

  const origins = (storageState.origins ?? []).map((o) => ({
    origin: o.origin,
    localStorage: o.localStorage ?? [],
  }));

  return { cookies, origins };
}

// ---------------------------------------------------------------------------
// Session state collectors — extract cookies + localStorage from live browser
// ---------------------------------------------------------------------------

/**
 * Extract localStorage entries from the current page context.
 * Returns an array of { origin, localStorage: [{ name, value }] }.
 */
async function extractLocalStorage(page) {
  try {
    const data = await page.evaluate(() => {
      try {
        const entries = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          entries.push({ name: key, value: localStorage.getItem(key) });
        }
        return { origin: window.location.origin, localStorage: entries };
      } catch {
        return null;
      }
    });
    if (data && data.localStorage.length > 0) {
      return [data];
    }
  } catch { /* page navigating or closed */ }
  return [];
}

/**
 * Collect full session state from a Puppeteer page.
 * @param {object} page - Puppeteer page
 * @returns {{ cookies: Array, origins: Array }}
 */
export async function collectPuppeteerState(page) {
  // Cookies via CDP
  const client = await page.createCDPSession();
  const { cookies: cdpCookies } = await client.send('Network.getAllCookies');
  await client.detach();
  const cookies = normalizePuppeteerCookies(cdpCookies);

  // localStorage via page.evaluate
  const origins = await extractLocalStorage(page);

  return { cookies, origins };
}

/**
 * Collect full session state from a Playwright context.
 * @param {object} context - Playwright BrowserContext
 * @returns {{ cookies: Array, origins: Array }}
 */
export async function collectPlaywrightState(context) {
  const storageState = await context.storageState();
  return normalizePlaywrightState(storageState);
}

/**
 * Start a periodic snapshot saver. Collects session state while the browser
 * is still alive and writes it to snapshot.json every `intervalMs`.
 *
 * @param {Function} collectFn - async () => { cookies, origins }
 * @param {string} profile - profile name
 * @param {Function} loadSnapshotFn - async (profile) => snapshot
 * @param {Function} saveSnapshotFn - async (profile, data) => void
 * @param {number} [intervalMs=30000] - save interval in ms
 * @returns {{ stop: Function, saveNow: Function }}
 */
export function startPeriodicSnapshotSave(collectFn, profile, loadSnapshotFn, saveSnapshotFn, intervalMs = 30000) {
  let timer = null;
  let saving = false;

  const save = async () => {
    if (saving) return; // prevent overlapping saves
    saving = true;
    try {
      const { cookies, origins } = await collectFn();
      const existing = await loadSnapshotFn(profile);
      const updated = updateSnapshot(existing, { cookies, origins });
      await saveSnapshotFn(profile, updated);
    } catch {
      // Browser might be closed or navigating — silently ignore
    } finally {
      saving = false;
    }
  };

  timer = setInterval(save, intervalMs);

  return {
    stop: () => { if (timer) { clearInterval(timer); timer = null; } },
    saveNow: save,
  };
}
