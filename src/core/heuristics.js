const LOGIN_URL_PATTERN = /login|signin|sign-in|auth/i;
const POLL_INTERVAL_MS = 2000;
const DEFAULT_TIMEOUT_MIN = 5;

function isLoginUrl(url) {
  return LOGIN_URL_PATTERN.test(url);
}

export async function getCookieCount(page, runner) {
  if (runner === 'puppeteer') {
    const client = await page.createCDPSession();
    const { cookies } = await client.send('Network.getAllCookies');
    await client.detach();
    return cookies.length;
  }
  // playwright
  const cookies = await page.context().cookies();
  return cookies.length;
}

export async function waitForLoginComplete(page, { runner, waitMinutes } = {}) {
  const timeout = (waitMinutes ?? DEFAULT_TIMEOUT_MIN) * 60 * 1000;
  const start = Date.now();
  const initialCookieCount = await getCookieCount(page, runner);

  return new Promise((resolve) => {
    const timer = setInterval(async () => {
      const elapsed = Date.now() - start;

      // timeout reached — resolve anyway
      if (elapsed >= timeout) {
        clearInterval(timer);
        console.log('[sessionsnap] Timeout reached, capturing current state...');
        resolve(false);
        return;
      }

      const currentUrl = page.url();
      const urlClear = !isLoginUrl(currentUrl);

      let cookieIncreased = false;
      try {
        const count = await getCookieCount(page, runner);
        cookieIncreased = count > initialCookieCount;
      } catch { /* page may have navigated */ }

      if (urlClear || cookieIncreased) {
        clearInterval(timer);
        resolve(true);
      }
    }, POLL_INTERVAL_MS);
  });
}
