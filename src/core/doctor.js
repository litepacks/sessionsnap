/**
 * Doctor — checks whether a saved session is still valid.
 *
 * Strategy:
 *   1. Launch a headless browser with the saved profile (userDataDir)
 *   2. Navigate to the profile's finalUrl (or a custom URL)
 *   3. Run a series of health checks:
 *      a) HTTP status code (page response)
 *      b) URL redirect check (did it redirect to a login/auth page?)
 *      c) Cookie count (are session cookies still present?)
 *      d) Cookie expiry (are any session cookies expired?)
 *   4. Report results with pass/fail per check
 */

const LOGIN_URL_PATTERN = /login|signin|sign-in|auth|sso|oauth/i;

/**
 * @param {object} page - Puppeteer or Playwright page
 * @param {string} runner - 'puppeteer' or 'playwright'
 * @param {object} snapshot - loaded snapshot object
 * @param {object} opts - { url?: string }
 * @returns {object} { healthy: boolean, checks: Array<{name, status, detail}> }
 */
export async function runDoctorChecks(page, runner, snapshot, opts = {}) {
  const targetUrl = opts.url || snapshot.meta.finalUrl || snapshot.meta.startUrl;
  const checks = [];
  let httpStatus = null;

  // Navigate and capture response
  console.log(`[sessionsnap] Navigating to: ${targetUrl}`);
  try {
    if (runner === 'puppeteer') {
      const response = await page.goto(targetUrl, { waitUntil: 'networkidle0', timeout: 30000 });
      httpStatus = response?.status() ?? null;
    } else {
      const response = await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 30000 });
      httpStatus = response?.status() ?? null;
    }
  } catch (err) {
    // Fallback for timeout
    try {
      if (runner === 'puppeteer') {
        const response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        httpStatus = response?.status() ?? null;
      } else {
        const response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        httpStatus = response?.status() ?? null;
      }
    } catch {
      checks.push({ name: 'Navigation', status: 'fail', detail: `Failed to navigate: ${err.message}` });
      return { healthy: false, checks };
    }
  }

  // Wait for page to settle
  try {
    if (runner === 'puppeteer') {
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 10000 }).catch(() => {});
    } else {
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    }
  } catch { /* ignore */ }

  // --- Check 1: HTTP Status ---
  if (httpStatus !== null) {
    if (httpStatus >= 200 && httpStatus < 400) {
      checks.push({ name: 'HTTP Status', status: 'pass', detail: `${httpStatus}` });
    } else if (httpStatus === 401 || httpStatus === 403) {
      checks.push({ name: 'HTTP Status', status: 'fail', detail: `${httpStatus} — Authentication required` });
    } else {
      checks.push({ name: 'HTTP Status', status: 'warn', detail: `${httpStatus}` });
    }
  } else {
    checks.push({ name: 'HTTP Status', status: 'warn', detail: 'Could not determine status' });
  }

  // --- Check 2: URL Redirect ---
  const currentUrl = page.url();
  const wasRedirected = currentUrl !== targetUrl;
  const redirectedToLogin = LOGIN_URL_PATTERN.test(currentUrl);

  if (redirectedToLogin) {
    checks.push({
      name: 'Login Redirect',
      status: 'fail',
      detail: `Redirected to login page: ${currentUrl}`,
    });
  } else if (wasRedirected) {
    checks.push({
      name: 'Login Redirect',
      status: 'warn',
      detail: `Redirected to: ${currentUrl} (not a login page)`,
    });
  } else {
    checks.push({
      name: 'Login Redirect',
      status: 'pass',
      detail: `No redirect — stayed on target URL`,
    });
  }

  // --- Check 3: Cookie Count ---
  let currentCookieCount = 0;
  try {
    if (runner === 'puppeteer') {
      const client = await page.createCDPSession();
      const { cookies } = await client.send('Network.getAllCookies');
      await client.detach();
      currentCookieCount = cookies.length;
    } else {
      const cookies = await page.context().cookies();
      currentCookieCount = cookies.length;
    }
  } catch { /* ignore */ }

  const snapshotCookieCount = snapshot.cookies?.length ?? 0;

  if (snapshotCookieCount === 0) {
    // Snapshot had no cookies — session may rely on userDataDir (localStorage, indexedDB)
    checks.push({
      name: 'Cookie Count',
      status: currentCookieCount > 0 ? 'pass' : 'pass',
      detail: currentCookieCount > 0
        ? `${currentCookieCount} cookies (snapshot had none — session uses userDataDir)`
        : `No cookies (snapshot had none — session relies on userDataDir)`,
    });
  } else if (currentCookieCount >= snapshotCookieCount) {
    checks.push({
      name: 'Cookie Count',
      status: 'pass',
      detail: `${currentCookieCount} cookies (snapshot had ${snapshotCookieCount})`,
    });
  } else if (currentCookieCount > 0) {
    checks.push({
      name: 'Cookie Count',
      status: 'warn',
      detail: `${currentCookieCount} cookies (snapshot had ${snapshotCookieCount} — some may have expired)`,
    });
  } else {
    checks.push({
      name: 'Cookie Count',
      status: 'fail',
      detail: `No cookies found (snapshot had ${snapshotCookieCount})`,
    });
  }

  // --- Check 4: Cookie Expiry ---
  const now = Date.now() / 1000;
  const expiredCookies = (snapshot.cookies ?? []).filter(
    (c) => c.expires && c.expires > 0 && c.expires < now
  );

  if (expiredCookies.length === 0) {
    checks.push({
      name: 'Cookie Expiry',
      status: 'pass',
      detail: `No expired cookies in snapshot`,
    });
  } else {
    const names = expiredCookies.slice(0, 5).map((c) => c.name).join(', ');
    const extra = expiredCookies.length > 5 ? ` and ${expiredCookies.length - 5} more` : '';
    checks.push({
      name: 'Cookie Expiry',
      status: 'warn',
      detail: `${expiredCookies.length} expired cookie(s): ${names}${extra}`,
    });
  }

  // --- Check 5: localStorage ---
  const snapshotOrigins = snapshot.origins ?? [];
  const snapshotLsCount = snapshotOrigins.reduce((sum, o) => sum + (o.localStorage?.length ?? 0), 0);

  let currentLsCount = 0;
  try {
    currentLsCount = await page.evaluate(() => {
      try { return localStorage.length; } catch { return 0; }
    });
  } catch { /* ignore */ }

  if (snapshotLsCount === 0 && currentLsCount === 0) {
    checks.push({
      name: 'localStorage',
      status: 'pass',
      detail: `No localStorage entries (none in snapshot either)`,
    });
  } else if (snapshotLsCount === 0 && currentLsCount > 0) {
    checks.push({
      name: 'localStorage',
      status: 'pass',
      detail: `${currentLsCount} entries (snapshot had none — new data from session)`,
    });
  } else if (currentLsCount >= snapshotLsCount) {
    checks.push({
      name: 'localStorage',
      status: 'pass',
      detail: `${currentLsCount} entries (snapshot had ${snapshotLsCount})`,
    });
  } else if (currentLsCount > 0) {
    checks.push({
      name: 'localStorage',
      status: 'warn',
      detail: `${currentLsCount} entries (snapshot had ${snapshotLsCount} — some may be cleared)`,
    });
  } else {
    checks.push({
      name: 'localStorage',
      status: 'fail',
      detail: `No localStorage entries (snapshot had ${snapshotLsCount})`,
    });
  }

  // --- Check 6: Page Content (login form detection) ---
  let hasLoginForm = false;
  try {
    hasLoginForm = await page.evaluate(() => {
      const inputs = document.querySelectorAll('input[type="password"]');
      if (inputs.length > 0) return true;
      const forms = document.querySelectorAll('form');
      for (const form of forms) {
        const action = (form.action || '').toLowerCase();
        if (/login|signin|auth|session/.test(action)) return true;
      }
      return false;
    });
  } catch { /* ignore */ }

  if (hasLoginForm) {
    checks.push({
      name: 'Page Content',
      status: 'fail',
      detail: `Login form detected on page — session likely expired`,
    });
  } else {
    checks.push({
      name: 'Page Content',
      status: 'pass',
      detail: `No login form detected`,
    });
  }

  // --- Overall health ---
  const hasFail = checks.some((c) => c.status === 'fail');
  const healthy = !hasFail;

  return { healthy, checks, currentUrl, httpStatus, currentCookieCount };
}
