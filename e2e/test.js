/**
 * E2E Docker Pipeline Test
 *
 * Starts a demo web app, launches a real Chrome browser via puppeteer-core,
 * performs a full login, then exercises the entire sessionsnap pipeline:
 *
 *   1. Programmatic login  → capture session (cookies + localStorage)
 *   2. status              → verify profile info
 *   3. doctor              → headless health check on source profile
 *   4. export --stdout     → encrypted base64 bundle
 *   5. import --stdin      → restore into a new profile
 *   6. Verify imported     → snapshot data integrity + restore cookies → dashboard access
 *   7. export --out / import --file → file-based pipeline
 *   8. wrong key           → error handling
 *   9. clean               → remove profiles
 *
 * Works both locally (if Chrome is installed) and in Docker (CHROME_PATH set).
 *
 * Usage:
 *   node --test e2e/test.js
 *   docker compose -f e2e/docker-compose.yml up --build --abort-on-container-exit
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Project imports
import { getChromeExecutable, getChromeArgs } from '../src/puppeteer/browser.js';
import { createSnapshot, collectPuppeteerState } from '../src/core/snapshot.js';
import { ensureProfileDir, saveSnapshot, loadSnapshot, getProfileDir, DEFAULT_VIEWPORT } from '../src/store.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, '..', 'bin', 'sessionsnap.js');
const APP = join(__dirname, 'app.js');
const PORT = parseInt(process.env.E2E_PORT || '3456', 10);
const BASE_URL = `http://localhost:${PORT}`;

const ts = Date.now();
const PROFILE_SRC = `__e2e_live_${ts}`;
const PROFILE_DST = `__e2e_live_dst_${ts}`;
const PROFILE_FILE = `__e2e_live_file_${ts}`;
const PASSPHRASE = `e2e-live-key-${ts}`;
const ENC_FILE = join(__dirname, `__e2e_live_${ts}.enc`);

// ---- Helpers ----

/** Run CLI command, return { code, stdout, stderr }. */
function cli(args, opts = {}) {
  return new Promise((resolve) => {
    const child = execFile('node', [CLI, ...args], {
      timeout: 60000,
      env: { ...process.env, ...opts.env },
      ...opts,
    }, (error, stdout, stderr) => {
      resolve({
        code: error ? error.code ?? 1 : 0,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
      });
    });
    if (opts.input) {
      child.stdin.write(opts.input);
      child.stdin.end();
    }
  });
}

/** Wait until a URL responds with 200. */
async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch { /* not ready yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server not ready at ${url} after ${timeoutMs}ms`);
}

/** Launch a headless browser with the given userDataDir, run fn(page, browser), then close. */
async function withBrowser(puppeteer, executablePath, userDataDir, fn) {
  const browser = await puppeteer.default.launch({
    headless: true,
    executablePath,
    userDataDir,
    defaultViewport: DEFAULT_VIEWPORT,
    args: getChromeArgs(DEFAULT_VIEWPORT),
  });
  try {
    const page = (await browser.pages())[0] ?? await browser.newPage();
    return await fn(page, browser);
  } finally {
    await browser.close().catch(() => {});
  }
}

// ===========================================================================
// TEST SUITE
// ===========================================================================

describe('E2E Docker Pipeline (live browser)', () => {
  let appProcess;
  let puppeteer;
  let executablePath;

  // ---- Setup: Start demo app + resolve Chrome ----
  before(async () => {
    // Start the demo app in a child process
    appProcess = fork(APP, [], {
      env: { ...process.env, PORT: String(PORT) },
      stdio: 'pipe',
    });
    appProcess.stdout?.on('data', (d) => process.stderr.write(`  [app] ${d}`));
    appProcess.stderr?.on('data', (d) => process.stderr.write(`  [app:err] ${d}`));

    await waitForServer(`${BASE_URL}/login`);
    console.log(`[e2e] Demo app ready at ${BASE_URL}`);

    // Resolve Chrome
    puppeteer = await import('puppeteer-core');
    executablePath = getChromeExecutable();
    console.log(`[e2e] Chrome: ${executablePath}`);
  });

  // ---- Teardown ----
  after(async () => {
    // Kill demo app
    if (appProcess) {
      appProcess.kill('SIGTERM');
      await new Promise((r) => {
        appProcess.on('exit', r);
        setTimeout(r, 3000); // fallback timeout
      });
    }

    // Clean up profiles
    for (const p of [PROFILE_SRC, PROFILE_DST, PROFILE_FILE]) {
      try { await rm(getProfileDir(p), { recursive: true, force: true }); } catch {}
    }
    try { await rm(ENC_FILE); } catch {}
  });

  // =======================================================================
  // 1. Programmatic Login + Session Capture
  // =======================================================================
  describe('capture (programmatic login)', () => {
    it('should login, capture cookies and localStorage', async () => {
      const userDataDir = await ensureProfileDir(PROFILE_SRC);

      await withBrowser(puppeteer, executablePath, userDataDir, async (page) => {
        // Navigate to login page
        await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle0' });
        const loginTitle = await page.title();
        assert.ok(loginTitle.includes('Login'), 'should be on login page');

        // Fill in credentials and submit
        await page.type('#username', 'admin');
        await page.type('#password', 'password123');
        await Promise.all([
          page.waitForNavigation({ waitUntil: 'networkidle0' }),
          page.click('#submitBtn'),
        ]);

        // Verify redirect to dashboard
        const currentUrl = page.url();
        assert.ok(currentUrl.includes('/dashboard'), `should redirect to dashboard, got: ${currentUrl}`);

        // Wait for localStorage to be set by the dashboard JS
        await page.waitForFunction(() => localStorage.getItem('access_token') !== null, { timeout: 5000 });

        // Collect session state
        const { cookies, origins } = await collectPuppeteerState(page);

        assert.ok(cookies.length >= 2, `should have ≥2 cookies, got: ${cookies.length}`);
        assert.ok(cookies.some((c) => c.name === 'session'), 'should have session cookie');

        assert.ok(origins.length >= 1, 'should have ≥1 localStorage origin');
        const lsEntries = origins[0]?.localStorage ?? [];
        assert.ok(lsEntries.some((e) => e.name === 'access_token'), 'should have access_token');
        assert.ok(lsEntries.some((e) => e.name === 'user'), 'should have user data');

        // Save snapshot
        const snapshot = createSnapshot({
          runner: 'puppeteer',
          profile: PROFILE_SRC,
          startUrl: `${BASE_URL}/login`,
          finalUrl: currentUrl,
          cookies,
          origins,
        });
        await saveSnapshot(PROFILE_SRC, snapshot);

        assert.ok(existsSync(join(userDataDir, 'snapshot.json')), 'snapshot.json should be created');
      });
    });
  });

  // =======================================================================
  // 2. Status Command
  // =======================================================================
  describe('status', () => {
    it('should display captured profile info', async () => {
      const { code, stdout } = await cli(['status', '--profile', PROFILE_SRC]);
      assert.equal(code, 0);
      assert.ok(stdout.includes(PROFILE_SRC), 'should show profile name');
      assert.ok(stdout.includes('puppeteer'), 'should show runner');
      assert.ok(stdout.includes('dashboard'), 'should show final URL');
    });
  });

  // =======================================================================
  // 3. Doctor on source profile
  //
  // NOTE: On macOS, headless Chrome can't decrypt cookies from the Keychain,
  // so the doctor will report cookies as missing. This works correctly in
  // Docker/Linux where Chrome uses a simpler encryption scheme.
  // We test the doctor runs and returns valid JSON; in Docker we also
  // verify the session is healthy.
  // =======================================================================
  describe('doctor (source profile)', () => {
    it('should run doctor and return valid JSON output', async () => {
      const { code, stdout, stderr } = await cli([
        'doctor', '--profile', PROFILE_SRC,
        '--url', `${BASE_URL}/dashboard`,
        '--json',
      ]);

      // Parse JSON from stdout (doctor logs status lines before JSON block)
      const jsonStart = stdout.indexOf('{');
      const jsonEnd = stdout.lastIndexOf('}');
      assert.ok(jsonStart >= 0 && jsonEnd > jsonStart, `doctor should produce JSON output. stdout: ${stdout}, stderr: ${stderr}`);

      const result = JSON.parse(stdout.slice(jsonStart, jsonEnd + 1));
      assert.ok(Array.isArray(result.checks), 'should have checks array');
      assert.ok(result.checks.length >= 3, 'should have multiple checks');
      assert.ok('healthy' in result, 'should have healthy field');

      // In Docker/CI, session should be healthy (Chrome can read cookies headless on Linux)
      const inDocker = existsSync('/.dockerenv');
      const inCI = !!process.env.CI;
      if (inDocker || inCI) {
        assert.equal(code, 0, `doctor should pass in CI: ${stderr}`);
        assert.equal(result.healthy, true, `session should be healthy in CI: ${JSON.stringify(result.checks, null, 2)}`);

        const httpCheck = result.checks.find((c) => c.name === 'HTTP Status');
        assert.equal(httpCheck?.status, 'pass', 'HTTP Status should pass');

        const redirectCheck = result.checks.find((c) => c.name === 'Login Redirect');
        assert.equal(redirectCheck?.status, 'pass', 'Login Redirect should pass');
      } else {
        // On macOS headless, Chrome can't decrypt cookies from Keychain
        // Doctor will likely report session as unhealthy — that's expected
        console.log('[e2e] Doctor result (local/macOS):', JSON.stringify(result, null, 2));
        console.log('[e2e] Note: On macOS, headless Chrome cannot decrypt Keychain cookies.');
        console.log('[e2e]       Full doctor validation runs in Docker (CI=true).');
      }
    });
  });

  // =======================================================================
  // 4. Export → Import via stdout/stdin
  // =======================================================================
  describe('export --stdout → import --stdin', () => {
    let base64Bundle;

    it('should export the live profile as encrypted base64', async () => {
      const { code, stdout, stderr } = await cli([
        'export', '--profile', PROFILE_SRC, '--key', PASSPHRASE, '--stdout',
      ]);
      assert.equal(code, 0, `export failed: ${stderr}`);
      base64Bundle = stdout.trim();
      assert.ok(base64Bundle.length > 200, 'should produce substantial base64 output');

      // Must not contain plaintext secrets
      assert.ok(!base64Bundle.includes('session'), 'base64 should not contain plaintext cookie names');
    });

    it('should import into a new profile from stdin', async () => {
      assert.ok(base64Bundle, 'base64Bundle must exist');
      const { code, stdout, stderr } = await cli([
        'import', '--profile', PROFILE_DST, '--key', PASSPHRASE, '--stdin',
      ], { input: base64Bundle });
      assert.equal(code, 0, `import failed: ${stderr}`);
      assert.ok(stdout.includes('Imported'), 'should confirm import');
    });

    it('imported snapshot should preserve all data', async () => {
      const snapshot = JSON.parse(
        await readFile(join(getProfileDir(PROFILE_DST), 'snapshot.json'), 'utf-8'),
      );
      assert.equal(snapshot.meta.profile, PROFILE_DST, 'profile name updated');
      assert.equal(snapshot.meta.runner, 'puppeteer');
      assert.ok(snapshot.meta.finalUrl.includes('/dashboard'), 'finalUrl preserved');
      assert.ok(snapshot.cookies.length >= 2, 'cookies preserved');
      assert.ok(snapshot.cookies.some((c) => c.name === 'session'), 'session cookie preserved');
      assert.ok(snapshot.origins.length >= 1, 'localStorage origins preserved');
      assert.ok(
        snapshot.origins[0].localStorage.some((e) => e.name === 'access_token'),
        'access_token preserved',
      );
    });

    it('should restore session via snapshot cookies (CI-style)', async () => {
      // This simulates what a CI pipeline does:
      // Load snapshot → set cookies in a fresh browser → verify session
      const snapshot = await loadSnapshot(PROFILE_DST);
      const { mkdtemp } = await import('node:fs/promises');
      const { tmpdir } = await import('node:os');
      const tmpDir = await mkdtemp(join(tmpdir(), 'e2e-verify-'));

      try {
        await withBrowser(puppeteer, executablePath, tmpDir, async (page) => {
          // Set cookies from snapshot (the CI-portable approach)
          const cookiesForPuppeteer = snapshot.cookies.map((c) => ({
            name: c.name,
            value: c.value,
            domain: c.domain || `localhost`,
            path: c.path || '/',
            httpOnly: c.httpOnly ?? false,
            secure: false, // local server is HTTP
            sameSite: c.sameSite || 'Lax',
          }));
          await page.setCookie(...cookiesForPuppeteer);

          // Navigate to protected page
          await page.goto(`${BASE_URL}/dashboard`, { waitUntil: 'networkidle0' });

          const currentUrl = page.url();
          assert.ok(
            currentUrl.includes('/dashboard'),
            `should stay on dashboard with restored cookies, got: ${currentUrl}`,
          );

          // Dashboard content
          const bodyText = await page.evaluate(() => document.body.innerText);
          assert.ok(bodyText.includes('Welcome'), 'should show welcome message');
          assert.ok(bodyText.includes('Authenticated'), 'should show authenticated badge');
        });
      } finally {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    it('imported Chrome session files should exist', async () => {
      const dstDir = getProfileDir(PROFILE_DST);
      // The bundle includes Chrome session files — verify they were restored
      assert.ok(existsSync(join(dstDir, 'snapshot.json')), 'snapshot.json');

      // Chrome session files (may or may not exist depending on source profile content)
      // We just verify the import didn't break the profile structure
      const { code } = await cli(['status', '--profile', PROFILE_DST]);
      assert.equal(code, 0, 'status should work on imported profile');
    });
  });

  // =======================================================================
  // 5. Export → Import via file
  // =======================================================================
  describe('export --out → import --file', () => {
    it('should export to encrypted file', async () => {
      const { code, stderr } = await cli([
        'export', '--profile', PROFILE_SRC, '--key', PASSPHRASE, '--out', ENC_FILE,
      ]);
      assert.equal(code, 0, `export failed: ${stderr}`);

      const fileData = await readFile(ENC_FILE);
      assert.ok(fileData.length > 100, 'encrypted file should have content');
    });

    it('should import from encrypted file', async () => {
      const { code, stdout, stderr } = await cli([
        'import', '--profile', PROFILE_FILE, '--key', PASSPHRASE, '--file', ENC_FILE,
      ]);
      assert.equal(code, 0, `import failed: ${stderr}`);
      assert.ok(stdout.includes('Imported'), 'should confirm import');
    });

    it('file-imported snapshot should match source', async () => {
      const src = await loadSnapshot(PROFILE_SRC);
      const dst = JSON.parse(
        await readFile(join(getProfileDir(PROFILE_FILE), 'snapshot.json'), 'utf-8'),
      );
      assert.equal(dst.meta.profile, PROFILE_FILE, 'profile name updated');
      assert.equal(dst.cookies.length, src.cookies.length, 'same cookie count');
      assert.equal(dst.origins.length, src.origins.length, 'same origins count');

      // Cookie values should match
      for (const srcCookie of src.cookies) {
        const dstCookie = dst.cookies.find((c) => c.name === srcCookie.name);
        assert.ok(dstCookie, `cookie ${srcCookie.name} should exist`);
        assert.equal(dstCookie.value, srcCookie.value, `cookie ${srcCookie.name} value should match`);
      }
    });
  });

  // =======================================================================
  // 6. Error Cases
  // =======================================================================
  describe('error handling', () => {
    it('should fail with wrong passphrase', async () => {
      const { code, stderr } = await cli([
        'import', '--profile', '__tmp__', '--key', 'wrong-key', '--file', ENC_FILE,
      ]);
      assert.notEqual(code, 0);
      assert.ok(stderr.includes('Decryption failed') || stderr.includes('Error'));
    });

    it('should fail export for non-existent profile', async () => {
      const { code, stderr } = await cli([
        'export', '--profile', '__nonexistent__', '--key', PASSPHRASE, '--stdout',
      ]);
      assert.notEqual(code, 0);
      assert.ok(stderr.includes('Error'));
    });
  });

  // =======================================================================
  // 7. Clean
  // =======================================================================
  describe('clean', () => {
    it('should delete profiles', async () => {
      for (const p of [PROFILE_DST, PROFILE_FILE]) {
        if (!existsSync(getProfileDir(p))) continue;
        const { code } = await cli(['clean', '--profile', p, '--force']);
        assert.equal(code, 0, `clean ${p} should succeed`);
        assert.ok(!existsSync(getProfileDir(p)), `${p} should be gone`);
      }
    });
  });
});
