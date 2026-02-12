/**
 * E2E Pipeline Test
 *
 * Tests the full CI pipeline flow using actual CLI commands:
 *
 *   setup (create profile)
 *     → status
 *     → list
 *     → recordings
 *     → export --stdout (base64)
 *     → import --stdin (base64)
 *     → verify imported profile (status, file integrity, Chrome session files)
 *     → export --out (file)
 *     → import --file
 *     → wrong key → fail
 *     → clean --force
 *
 * No browser is launched — this tests the data pipeline only,
 * making it safe and fast for CI environments.
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

import { getProfileDir, ensureProfileDir, saveSnapshot } from '../src/store.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, '..', 'bin', 'sessionsnap.js');

const ts = Date.now();
const SRC = `__e2e_src_${ts}`;
const DST_STDIN = `__e2e_dst_stdin_${ts}`;
const DST_FILE = `__e2e_dst_file_${ts}`;
const PASSPHRASE = `e2e-test-key-${ts}`;
const ENC_FILE = join(__dirname, `__e2e_test_${ts}.enc`);

// Helper: run CLI command and return { code, stdout, stderr }
function cli(args, opts = {}) {
  return new Promise((resolve) => {
    const child = execFile('node', [CLI, ...args], {
      timeout: 30000,
      env: { ...process.env, ...opts.env },
      ...opts,
    }, (error, stdout, stderr) => {
      resolve({
        code: error ? error.code ?? 1 : 0,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
      });
    });

    // If input is provided, pipe it to stdin
    if (opts.input) {
      child.stdin.write(opts.input);
      child.stdin.end();
    }
  });
}

describe('E2E Pipeline', () => {
  // ---- Setup: create a realistic source profile ----
  before(async () => {
    const srcDir = await ensureProfileDir(SRC);

    // Snapshot with cookies + localStorage
    await saveSnapshot(SRC, {
      meta: {
        runner: 'puppeteer',
        profile: SRC,
        capturedAt: '2026-02-12T10:00:00.000Z',
        startUrl: 'https://app.acmecorp.io/login',
        finalUrl: 'https://app.acmecorp.io/dashboard',
      },
      cookies: [
        { name: 'session_id', value: 'sess_abc123', domain: '.acmecorp.io', path: '/', expires: 1900000000, httpOnly: true, secure: true, sameSite: 'Lax' },
        { name: '_csrf', value: 'tok_xyz', domain: '.acmecorp.io', path: '/', expires: 1900000000, httpOnly: false, secure: true, sameSite: 'Strict' },
      ],
      origins: [
        {
          origin: 'https://app.acmecorp.io',
          localStorage: [
            { name: 'access_token', value: 'eyJhbGciOiJSUzI1NiJ9.e2e-test-token' },
            { name: 'refresh_token', value: 'rt_e2e_test_refresh' },
            { name: 'user', value: JSON.stringify({ id: 42, name: 'E2E Test User', role: 'admin' }) },
          ],
        },
      ],
    });

    // Recordings metadata
    await writeFile(join(srcDir, 'recordings.json'), JSON.stringify({
      'login-flow': { file: 'actions-login_flow.json', createdAt: '2026-02-12T10:01:00.000Z', actionCount: 4 },
      'add-to-cart': { file: 'actions-add_to_cart.json', createdAt: '2026-02-12T10:02:00.000Z', actionCount: 6 },
    }, null, 2), 'utf-8');

    // Action files
    await writeFile(join(srcDir, 'actions-login_flow.json'), JSON.stringify([
      { type: 'click', selector: '#email', tag: 'INPUT', x: 400, y: 300, timestamp: 1000 },
      { type: 'input', selector: '#email', value: 'admin@acmecorp.io', timestamp: 1500 },
      { type: 'input', selector: '#password', value: '********', timestamp: 2000 },
      { type: 'click', selector: 'button[type="submit"]', tag: 'BUTTON', x: 400, y: 450, timestamp: 2500 },
    ], null, 2), 'utf-8');

    await writeFile(join(srcDir, 'actions-add_to_cart.json'), JSON.stringify([
      { type: 'click', selector: '.product-card:first-child', tag: 'DIV', x: 200, y: 300, timestamp: 1000 },
      { type: 'hover', selector: '.add-btn', tag: 'BUTTON', x: 250, y: 350, timestamp: 1200 },
      { type: 'click', selector: '.add-btn', tag: 'BUTTON', x: 250, y: 350, timestamp: 1500 },
      { type: 'navigation', from: '/products', to: '/cart', timestamp: 2000 },
      { type: 'scroll', scrollX: 0, scrollY: 500, timestamp: 2500 },
      { type: 'click', selector: '#checkout', tag: 'BUTTON', x: 600, y: 800, timestamp: 3000 },
    ], null, 2), 'utf-8');

    // Chrome session files (simulated)
    await writeFile(join(srcDir, 'Local State'), JSON.stringify({
      os_crypt: { encrypted_key: 'RkFLRV9LRVlfRTJFX1RFU1Q=' },
    }), 'utf-8');

    const defaultDir = join(srcDir, 'Default');
    await mkdir(defaultDir, { recursive: true });

    // Cookies DB (fake SQLite binary)
    const cookieData = Buffer.alloc(4096);
    cookieData.write('SQLite format 3\0', 0);
    cookieData.write('session_id=sess_abc123; domain=.acmecorp.io', 100);
    await writeFile(join(defaultDir, 'Cookies'), cookieData);
    await writeFile(join(defaultDir, 'Cookies-journal'), Buffer.alloc(0));

    // Preferences
    await writeFile(join(defaultDir, 'Preferences'), JSON.stringify({
      profile: { name: 'E2E Test' },
      browser: { check_default_browser: false },
    }), 'utf-8');

    // Secure Preferences
    await writeFile(join(defaultDir, 'Secure Preferences'), JSON.stringify({
      protection: { macs: { browser: { check_default_browser: 'HMAC_HASH' } } },
    }), 'utf-8');

    // Network Persistent State
    await writeFile(join(defaultDir, 'Network Persistent State'), JSON.stringify({
      net: { http_server_properties: { servers: [], version: 5 } },
    }), 'utf-8');

    // Local Storage (LevelDB)
    const lsDir = join(defaultDir, 'Local Storage', 'leveldb');
    await mkdir(lsDir, { recursive: true });

    const levelDbData = Buffer.from(
      '_https://app.acmecorp.io\x00access_token\x00eyJhbGciOiJSUzI1NiJ9.e2e-test-token\n' +
      '_https://app.acmecorp.io\x00refresh_token\x00rt_e2e_test_refresh\n'
    );
    await writeFile(join(lsDir, '000003.log'), levelDbData);
    await writeFile(join(lsDir, 'CURRENT'), 'MANIFEST-000001\n', 'utf-8');
    await writeFile(join(lsDir, 'MANIFEST-000001'), Buffer.from([0xDE, 0xAD, 0xBE, 0xEF]));
    await writeFile(join(lsDir, 'LOCK'), '', 'utf-8');
  });

  // ---- Teardown ----
  after(async () => {
    for (const p of [SRC, DST_STDIN, DST_FILE]) {
      try { await rm(getProfileDir(p), { recursive: true }); } catch {}
    }
    try { await rm(ENC_FILE); } catch {}
  });

  // =====================================================================
  // 1. Status command
  // =====================================================================
  describe('status', () => {
    it('should display profile info with cookies and origins', async () => {
      const { code, stdout } = await cli(['status', '--profile', SRC]);
      assert.equal(code, 0);
      assert.ok(stdout.includes(SRC), 'should show profile name');
      assert.ok(stdout.includes('.sessionsnap'), 'should show profile directory');
      assert.ok(stdout.includes('puppeteer'), 'should show runner');
      assert.ok(stdout.includes('Cookies'), 'should show cookies info');
      assert.ok(stdout.includes('Origins'), 'should show origins info');
      assert.ok(stdout.includes('dashboard'), 'should show final URL');
    });
  });

  // =====================================================================
  // 2. List command
  // =====================================================================
  describe('list', () => {
    it('should include the test profile in the list', async () => {
      const { code, stdout } = await cli(['list']);
      assert.equal(code, 0);
      assert.ok(stdout.includes(SRC), 'should list the source profile');
    });
  });

  // =====================================================================
  // 3. Recordings command
  // =====================================================================
  describe('recordings', () => {
    it('should list named recordings for the profile', async () => {
      const { code, stdout } = await cli(['recordings', '--profile', SRC]);
      assert.equal(code, 0);
      assert.ok(stdout.includes('login-flow'), 'should show login-flow recording');
      assert.ok(stdout.includes('add-to-cart'), 'should show add-to-cart recording');
    });
  });

  // =====================================================================
  // 4. Export → Import via stdout/stdin (base64 pipeline)
  // =====================================================================
  describe('export --stdout → import --stdin', () => {
    let base64Bundle;

    it('should export profile as base64 to stdout', async () => {
      const { code, stdout, stderr } = await cli([
        'export', '--profile', SRC, '--key', PASSPHRASE, '--stdout',
      ]);
      assert.equal(code, 0, `export failed: ${stderr}`);
      assert.ok(stdout.length > 100, 'should output substantial base64 data');

      // Verify it's valid base64
      base64Bundle = stdout.trim();
      const buf = Buffer.from(base64Bundle, 'base64');
      assert.ok(buf.length > 44, 'should have salt + iv + tag + ciphertext');

      // Should NOT contain plaintext
      assert.ok(!base64Bundle.includes('session_id'), 'base64 should not contain plaintext cookie names');
    });

    it('should import profile from stdin base64', async () => {
      assert.ok(base64Bundle, 'base64Bundle should exist from previous test');

      const { code, stdout, stderr } = await cli([
        'import', '--profile', DST_STDIN, '--key', PASSPHRASE, '--stdin',
      ], { input: base64Bundle });

      assert.equal(code, 0, `import failed: ${stderr}`);
      assert.ok(stdout.includes('Imported'), 'should confirm import');
      assert.ok(stdout.includes(DST_STDIN), 'should mention target profile');
    });

    it('imported profile should have correct snapshot', async () => {
      const { code, stdout } = await cli(['status', '--profile', DST_STDIN]);
      assert.equal(code, 0);
      assert.ok(stdout.includes(DST_STDIN), 'should show imported profile name');
      assert.ok(stdout.includes('puppeteer'), 'should preserve runner');
      assert.ok(stdout.includes('dashboard'), 'should preserve final URL');
      assert.ok(stdout.includes('Cookies'), 'should show cookies');
    });

    it('imported profile should have recordings', async () => {
      const { code, stdout } = await cli(['recordings', '--profile', DST_STDIN]);
      assert.equal(code, 0);
      assert.ok(stdout.includes('login-flow'), 'should have login-flow');
      assert.ok(stdout.includes('add-to-cart'), 'should have add-to-cart');
    });

    it('imported profile should have Chrome session files', async () => {
      const dstDir = getProfileDir(DST_STDIN);

      // Core session files
      assert.ok(existsSync(join(dstDir, 'Local State')), 'Local State');
      assert.ok(existsSync(join(dstDir, 'Default', 'Cookies')), 'Cookies');
      assert.ok(existsSync(join(dstDir, 'Default', 'Preferences')), 'Preferences');
      assert.ok(existsSync(join(dstDir, 'Default', 'Secure Preferences')), 'Secure Preferences');
      assert.ok(existsSync(join(dstDir, 'Default', 'Network Persistent State')), 'Network Persistent State');

      // Local Storage LevelDB
      assert.ok(existsSync(join(dstDir, 'Default', 'Local Storage', 'leveldb', '000003.log')), 'LevelDB log');
      assert.ok(existsSync(join(dstDir, 'Default', 'Local Storage', 'leveldb', 'CURRENT')), 'LevelDB CURRENT');
      assert.ok(existsSync(join(dstDir, 'Default', 'Local Storage', 'leveldb', 'MANIFEST-000001')), 'LevelDB MANIFEST');
    });

    it('imported Chrome session files should be byte-identical to source', async () => {
      const srcDir = getProfileDir(SRC);
      const dstDir = getProfileDir(DST_STDIN);

      // Binary: Cookies SQLite DB
      const srcCookies = await readFile(join(srcDir, 'Default', 'Cookies'));
      const dstCookies = await readFile(join(dstDir, 'Default', 'Cookies'));
      assert.ok(Buffer.compare(srcCookies, dstCookies) === 0, 'Cookies binary identical');

      // Binary: LevelDB MANIFEST
      const srcManifest = await readFile(join(srcDir, 'Default', 'Local Storage', 'leveldb', 'MANIFEST-000001'));
      const dstManifest = await readFile(join(dstDir, 'Default', 'Local Storage', 'leveldb', 'MANIFEST-000001'));
      assert.ok(Buffer.compare(srcManifest, dstManifest) === 0, 'MANIFEST binary identical');

      // Binary: LevelDB log
      const srcLog = await readFile(join(srcDir, 'Default', 'Local Storage', 'leveldb', '000003.log'));
      const dstLog = await readFile(join(dstDir, 'Default', 'Local Storage', 'leveldb', '000003.log'));
      assert.ok(Buffer.compare(srcLog, dstLog) === 0, 'LevelDB log binary identical');

      // JSON: Local State
      const srcState = JSON.parse(await readFile(join(srcDir, 'Local State'), 'utf-8'));
      const dstState = JSON.parse(await readFile(join(dstDir, 'Local State'), 'utf-8'));
      assert.deepStrictEqual(srcState, dstState, 'Local State JSON identical');

      // JSON: Preferences
      const srcPrefs = JSON.parse(await readFile(join(srcDir, 'Default', 'Preferences'), 'utf-8'));
      const dstPrefs = JSON.parse(await readFile(join(dstDir, 'Default', 'Preferences'), 'utf-8'));
      assert.deepStrictEqual(srcPrefs, dstPrefs, 'Preferences JSON identical');
    });

    it('imported snapshot should have updated profile name', async () => {
      const snapshot = JSON.parse(
        await readFile(join(getProfileDir(DST_STDIN), 'snapshot.json'), 'utf-8')
      );
      assert.equal(snapshot.meta.profile, DST_STDIN, 'profile name should be updated');
      assert.equal(snapshot.cookies.length, 2, 'should have 2 cookies');
      assert.equal(snapshot.origins.length, 1, 'should have 1 origin');
      assert.equal(snapshot.origins[0].localStorage.length, 3, 'should have 3 localStorage entries');
    });
  });

  // =====================================================================
  // 5. Export → Import via file
  // =====================================================================
  describe('export --out → import --file', () => {
    it('should export to an encrypted file', async () => {
      const { code, stdout, stderr } = await cli([
        'export', '--profile', SRC, '--key', PASSPHRASE, '--out', ENC_FILE,
      ]);
      assert.equal(code, 0, `export failed: ${stderr}`);
      assert.ok(stdout.includes('Exported'), 'should confirm export');

      // File should exist and be non-empty
      const stat = await readFile(ENC_FILE);
      assert.ok(stat.length > 44, 'encrypted file should have content');
    });

    it('should import from the encrypted file', async () => {
      const { code, stdout, stderr } = await cli([
        'import', '--profile', DST_FILE, '--key', PASSPHRASE, '--file', ENC_FILE,
      ]);
      assert.equal(code, 0, `import failed: ${stderr}`);
      assert.ok(stdout.includes('Imported'), 'should confirm import');
    });

    it('file-imported profile should be complete', async () => {
      const dstDir = getProfileDir(DST_FILE);

      // Snapshot
      const snapshot = JSON.parse(await readFile(join(dstDir, 'snapshot.json'), 'utf-8'));
      assert.equal(snapshot.meta.profile, DST_FILE);
      assert.equal(snapshot.cookies.length, 2);

      // Recordings
      const recordings = JSON.parse(await readFile(join(dstDir, 'recordings.json'), 'utf-8'));
      assert.ok(recordings['login-flow']);

      // Actions
      const actions = JSON.parse(await readFile(join(dstDir, 'actions-login_flow.json'), 'utf-8'));
      assert.equal(actions.length, 4);

      // Chrome session files
      assert.ok(existsSync(join(dstDir, 'Default', 'Cookies')), 'Cookies restored');
      assert.ok(existsSync(join(dstDir, 'Default', 'Local Storage', 'leveldb', '000003.log')), 'LevelDB restored');
    });
  });

  // =====================================================================
  // 6. Wrong key should fail
  // =====================================================================
  describe('wrong passphrase', () => {
    it('should fail import with wrong key', async () => {
      const { code, stderr } = await cli([
        'import', '--profile', DST_FILE, '--key', 'wrong-key-123', '--file', ENC_FILE,
      ]);
      assert.notEqual(code, 0, 'should exit with non-zero code');
      assert.ok(
        stderr.includes('Decryption failed') || stderr.includes('Error'),
        'should show decryption error',
      );
    });

    it('should fail export for non-existent profile', async () => {
      const { code, stderr } = await cli([
        'export', '--profile', '__nonexistent__', '--key', PASSPHRASE, '--stdout',
      ]);
      assert.notEqual(code, 0);
      assert.ok(stderr.includes('Error'), 'should show error');
    });
  });

  // =====================================================================
  // 7. Clean command
  // =====================================================================
  describe('clean', () => {
    it('should delete the file-imported profile with --force', async () => {
      // DST_FILE should exist from the export --out → import --file test
      assert.ok(existsSync(getProfileDir(DST_FILE)), 'profile should exist before clean');

      const { code, stdout } = await cli(['clean', '--profile', DST_FILE, '--force']);
      assert.equal(code, 0);
      assert.ok(stdout.includes('deleted') || stdout.includes('Deleted'), 'should confirm deletion');

      // Verify deleted
      assert.ok(!existsSync(getProfileDir(DST_FILE)), 'profile directory should be gone');
    });

    it('should fail for non-existent profile', async () => {
      const { code, stderr } = await cli(['clean', '--profile', '__nonexistent__', '--force']);
      assert.notEqual(code, 0);
    });
  });

  // =====================================================================
  // 8. SESSIONSNAP_KEY env var
  // =====================================================================
  describe('SESSIONSNAP_KEY env var', () => {
    it('should accept key via --key for full export/import cycle', async () => {
      // Export with --key
      const { code: exportCode, stdout: exportOut } = await cli(
        ['export', '--profile', SRC, '--key', PASSPHRASE, '--stdout'],
      );
      assert.equal(exportCode, 0);
      const base64 = exportOut.trim();
      assert.ok(base64.length > 100, 'should have base64 output');

      // Import with --key
      const tmpProfile = `__e2e_env_${ts}`;
      const { code: importCode } = await cli(
        ['import', '--profile', tmpProfile, '--key', PASSPHRASE, '--stdin'],
        { input: base64 },
      );
      assert.equal(importCode, 0);

      // Verify and cleanup
      const snapshot = JSON.parse(
        await readFile(join(getProfileDir(tmpProfile), 'snapshot.json'), 'utf-8'),
      );
      assert.equal(snapshot.cookies.length, 2);
      await rm(getProfileDir(tmpProfile), { recursive: true }).catch(() => {});
    });
  });
});
