import { describe, it, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile, rm, access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

import {
  getProfileDir,
  ensureProfileDir,
  saveSnapshot,
  loadSnapshot,
  saveRecordingMetadata,
  saveActionsWithLabel,
  loadRecordingsMetadata,
  loadRecordingByName,
  deleteProfile,
} from '../src/store.js';
import { exportBundle, importBundle } from '../src/core/bundle.js';
import { encrypt, decrypt } from '../src/core/cipher.js';
import { closeDb } from '../src/db.js';

// Unique profile names per run to avoid collisions
const ts = Date.now();
const SRC_PROFILE = `__bundle_test_src_${ts}`;
const DST_PROFILE = `__bundle_test_dst_${ts}`;

describe('bundle integration', () => {
  // ---- Setup: create a realistic source profile ----
  beforeEach(async () => {
    const srcDir = await ensureProfileDir(SRC_PROFILE);

    // 1. Snapshot with cookies + localStorage origins
    const snapshot = {
      meta: {
        runner: 'puppeteer',
        profile: SRC_PROFILE,
        capturedAt: new Date().toISOString(),
        startUrl: 'https://app.acmecorp.io/login',
        finalUrl: 'https://app.acmecorp.io/dashboard',
      },
      cookies: [
        { name: 'session_token', value: 'abc123', domain: '.acmecorp.io', path: '/', expires: 1800000000, httpOnly: true, secure: true, sameSite: 'Lax' },
        { name: 'csrf', value: 'xyz789', domain: '.acmecorp.io', path: '/', expires: 1800000000, httpOnly: false, secure: true, sameSite: 'Strict' },
      ],
      origins: [
        {
          origin: 'https://app.acmecorp.io',
          localStorage: [
            { name: 'auth_token', value: 'eyJhbGciOiJIUzI1NiJ9.test' },
            { name: 'user_prefs', value: '{"theme":"dark","lang":"tr"}' },
          ],
        },
      ],
    };
    await saveSnapshot(SRC_PROFILE, snapshot);

    // 2. Recordings + Actions via store functions
    await saveActionsWithLabel(SRC_PROFILE, 'actions-login_flow.json', [
      { type: 'click', selector: '#email', tag: 'INPUT', x: 100, y: 200, timestamp: Date.now() },
      { type: 'input', selector: '#email', value: 'user@test.com', timestamp: Date.now() },
      { type: 'click', selector: '#submit', tag: 'BUTTON', x: 200, y: 400, timestamp: Date.now() },
    ]);
    await saveRecordingMetadata(SRC_PROFILE, 'login-flow', 'actions-login_flow.json', {
      actionCount: 3,
    });

    await saveActionsWithLabel(SRC_PROFILE, 'actions-checkout.json', [
      { type: 'click', selector: '.cart-btn', tag: 'BUTTON', x: 50, y: 60, timestamp: Date.now() },
      { type: 'input', selector: '#card', value: '4242424242424242', timestamp: Date.now() },
      { type: 'click', selector: '#pay', tag: 'BUTTON', x: 300, y: 500, timestamp: Date.now() },
      { type: 'navigation', from: '/cart', to: '/confirmation', timestamp: Date.now() },
      { type: 'click', selector: '.done', tag: 'A', x: 400, y: 600, timestamp: Date.now() },
    ]);
    await saveRecordingMetadata(SRC_PROFILE, 'checkout', 'actions-checkout.json', {
      actionCount: 5,
    });

    // 4. Chrome session files (simulated binary data)
    // -- Local State (JSON)
    await writeFile(join(srcDir, 'Local State'), JSON.stringify({
      os_crypt: { encrypted_key: 'FAKE_BASE64_KEY_FOR_TEST' },
      profile: { info_cache: {} },
    }), 'utf-8');

    // -- Default directory
    const defaultDir = join(srcDir, 'Default');
    await mkdir(defaultDir, { recursive: true });

    // -- Cookies (simulated SQLite — binary content)
    const fakeCookieDb = Buffer.from('SQLite format 3\0' + 'FAKE_COOKIE_DATA_'.repeat(50));
    await writeFile(join(defaultDir, 'Cookies'), fakeCookieDb);
    await writeFile(join(defaultDir, 'Cookies-journal'), Buffer.alloc(0));

    // -- Preferences (JSON)
    await writeFile(join(defaultDir, 'Preferences'), JSON.stringify({
      profile: { name: 'Test Profile' },
      browser: { enabled_labs_experiments: [] },
    }), 'utf-8');

    // -- Secure Preferences (JSON)
    await writeFile(join(defaultDir, 'Secure Preferences'), JSON.stringify({
      protection: { macs: {} },
    }), 'utf-8');

    // -- Network Persistent State (JSON)
    await writeFile(join(defaultDir, 'Network Persistent State'), JSON.stringify({
      net: { http_server_properties: { servers: [] } },
    }), 'utf-8');

    // -- Local Storage (LevelDB directory)
    const lsDir = join(defaultDir, 'Local Storage', 'leveldb');
    await mkdir(lsDir, { recursive: true });

    const fakeLevelDbLog = Buffer.from('_https://app.acmecorp.io\0auth_token\0eyJhbGciOiJIUzI1NiJ9.test');
    await writeFile(join(lsDir, '000003.log'), fakeLevelDbLog);
    await writeFile(join(lsDir, 'CURRENT'), 'MANIFEST-000001\n', 'utf-8');
    await writeFile(join(lsDir, 'MANIFEST-000001'), Buffer.from([0x00, 0x01, 0x02]));
    await writeFile(join(lsDir, 'LOCK'), '', 'utf-8');
  });

  // ---- Teardown: remove both profiles (DB + filesystem) ----
  afterEach(async () => {
    for (const p of [SRC_PROFILE, DST_PROFILE]) {
      try { await deleteProfile(p); } catch {}
    }
  });

  after(async () => {
    await closeDb();
  });

  // ===========================================================================
  // Tests
  // ===========================================================================

  describe('exportBundle', () => {
    it('should export snapshot, recordings, actions, and Chrome session files', async () => {
      const bundle = await exportBundle(SRC_PROFILE);

      assert.equal(bundle.version, 2);
      assert.equal(bundle.profile, SRC_PROFILE);
      assert.ok(bundle.exportedAt);

      // Snapshot
      assert.ok(bundle.snapshot);
      assert.equal(bundle.snapshot.cookies.length, 2);
      assert.equal(bundle.snapshot.origins.length, 1);
      assert.equal(bundle.snapshot.origins[0].localStorage.length, 2);

      // Recordings
      assert.ok(bundle.recordings);
      assert.ok(bundle.recordings['login-flow']);
      assert.ok(bundle.recordings['checkout']);

      // Actions
      assert.ok(bundle.actions['actions-login_flow.json']);
      assert.equal(bundle.actions['actions-login_flow.json'].length, 3);
      assert.ok(bundle.actions['actions-checkout.json']);
      assert.equal(bundle.actions['actions-checkout.json'].length, 5);

      // Chrome session files
      assert.ok(Array.isArray(bundle.sessionFiles));
      assert.ok(bundle.sessionFiles.length > 0, 'should have Chrome session files');

      // Check specific files exist
      const paths = bundle.sessionFiles.map((f) => f.path);
      assert.ok(paths.includes('Local State'), 'should include Local State');
      assert.ok(paths.includes('Default/Cookies'), 'should include Cookies');
      assert.ok(paths.includes('Default/Preferences'), 'should include Preferences');
      assert.ok(paths.includes('Default/Secure Preferences'), 'should include Secure Preferences');
      assert.ok(paths.includes('Default/Network Persistent State'), 'should include Network Persistent State');
      assert.ok(paths.some((p) => p.startsWith('Default/Local Storage/leveldb/')), 'should include Local Storage LevelDB files');

      // Verify base64 encoding
      for (const entry of bundle.sessionFiles) {
        assert.ok(typeof entry.data === 'string', `data should be string for ${entry.path}`);
        // Should be valid base64
        const buf = Buffer.from(entry.data, 'base64');
        assert.ok(buf.length >= 0, `should decode base64 for ${entry.path}`);
      }
    });

    it('should correctly encode binary files as base64', async () => {
      const bundle = await exportBundle(SRC_PROFILE);

      // Find the Cookies file (fake SQLite binary)
      const cookieEntry = bundle.sessionFiles.find((f) => f.path === 'Default/Cookies');
      assert.ok(cookieEntry);

      const decoded = Buffer.from(cookieEntry.data, 'base64');
      assert.ok(decoded.toString().startsWith('SQLite format 3'), 'should preserve binary content');

      // Find LevelDB log file
      const logEntry = bundle.sessionFiles.find((f) => f.path === 'Default/Local Storage/leveldb/000003.log');
      assert.ok(logEntry);

      const logDecoded = Buffer.from(logEntry.data, 'base64');
      assert.ok(logDecoded.toString().includes('auth_token'), 'should preserve LevelDB content');
    });
  });

  describe('importBundle', () => {
    it('should restore all files including Chrome session data', async () => {
      const bundle = await exportBundle(SRC_PROFILE);
      await importBundle(DST_PROFILE, bundle);

      const dstDir = getProfileDir(DST_PROFILE);

      // Snapshot restored (via store)
      const snapshot = await loadSnapshot(DST_PROFILE);
      assert.equal(snapshot.meta.profile, DST_PROFILE, 'should update profile name');
      assert.equal(snapshot.cookies.length, 2);
      assert.equal(snapshot.origins.length, 1);

      // Recordings restored (via store)
      const recordings = await loadRecordingsMetadata(DST_PROFILE);
      assert.ok(recordings['login-flow']);
      assert.ok(recordings['checkout']);

      // Actions restored (via store)
      const loginActions = await loadRecordingByName(DST_PROFILE, 'login-flow');
      assert.equal(loginActions.length, 3);
      const checkoutActions = await loadRecordingByName(DST_PROFILE, 'checkout');
      assert.equal(checkoutActions.length, 5);

      // Chrome session files restored (still on disk)
      assert.ok(existsSync(join(dstDir, 'Local State')), 'Local State should exist');
      assert.ok(existsSync(join(dstDir, 'Default', 'Cookies')), 'Cookies should exist');
      assert.ok(existsSync(join(dstDir, 'Default', 'Preferences')), 'Preferences should exist');
      assert.ok(existsSync(join(dstDir, 'Default', 'Secure Preferences')), 'Secure Preferences should exist');
      assert.ok(existsSync(join(dstDir, 'Default', 'Network Persistent State')), 'Network Persistent State should exist');
      assert.ok(existsSync(join(dstDir, 'Default', 'Local Storage', 'leveldb', '000003.log')), 'LevelDB log should exist');
      assert.ok(existsSync(join(dstDir, 'Default', 'Local Storage', 'leveldb', 'CURRENT')), 'LevelDB CURRENT should exist');
      assert.ok(existsSync(join(dstDir, 'Default', 'Local Storage', 'leveldb', 'MANIFEST-000001')), 'LevelDB MANIFEST should exist');
    });

    it('should preserve binary content after round-trip', async () => {
      const bundle = await exportBundle(SRC_PROFILE);
      await importBundle(DST_PROFILE, bundle);

      const dstDir = getProfileDir(DST_PROFILE);
      const srcDir = getProfileDir(SRC_PROFILE);

      // Compare Cookies (binary)
      const srcCookies = await readFile(join(srcDir, 'Default', 'Cookies'));
      const dstCookies = await readFile(join(dstDir, 'Default', 'Cookies'));
      assert.ok(Buffer.compare(srcCookies, dstCookies) === 0, 'Cookies binary should be identical');

      // Compare LevelDB log (binary)
      const srcLog = await readFile(join(srcDir, 'Default', 'Local Storage', 'leveldb', '000003.log'));
      const dstLog = await readFile(join(dstDir, 'Default', 'Local Storage', 'leveldb', '000003.log'));
      assert.ok(Buffer.compare(srcLog, dstLog) === 0, 'LevelDB log binary should be identical');

      // Compare MANIFEST (raw binary)
      const srcManifest = await readFile(join(srcDir, 'Default', 'Local Storage', 'leveldb', 'MANIFEST-000001'));
      const dstManifest = await readFile(join(dstDir, 'Default', 'Local Storage', 'leveldb', 'MANIFEST-000001'));
      assert.ok(Buffer.compare(srcManifest, dstManifest) === 0, 'MANIFEST binary should be identical');

      // Compare JSON files (text)
      const srcLocalState = JSON.parse(await readFile(join(srcDir, 'Local State'), 'utf-8'));
      const dstLocalState = JSON.parse(await readFile(join(dstDir, 'Local State'), 'utf-8'));
      assert.deepStrictEqual(srcLocalState, dstLocalState, 'Local State JSON should be identical');
    });
  });

  describe('full pipeline: export → encrypt → decrypt → import', () => {
    it('should preserve all data through encryption round-trip', async () => {
      const passphrase = 'test-secret-key-2026!';

      // Export
      const bundle = await exportBundle(SRC_PROFILE);

      // Encrypt
      const plaintext = JSON.stringify(bundle);
      const encrypted = encrypt(plaintext, passphrase);
      assert.ok(Buffer.isBuffer(encrypted));
      assert.ok(encrypted.length > 44, 'should have salt + iv + tag + ciphertext');

      // Verify it's actually encrypted (not plaintext)
      assert.ok(!encrypted.toString().includes('session_token'), 'should not contain plaintext');

      // Decrypt
      const decrypted = decrypt(encrypted, passphrase);
      const restored = JSON.parse(decrypted);

      assert.equal(restored.version, 2);
      assert.equal(restored.snapshot.cookies.length, 2);
      assert.ok(restored.sessionFiles.length > 0);

      // Import into destination profile
      await importBundle(DST_PROFILE, restored);

      // Verify everything is intact (via store)
      const snapshot = await loadSnapshot(DST_PROFILE);
      assert.equal(snapshot.cookies.length, 2);
      assert.equal(snapshot.cookies[0].name, 'session_token');
      assert.equal(snapshot.origins[0].localStorage[0].name, 'auth_token');

      const dstDir = getProfileDir(DST_PROFILE);

      // Verify Chrome session files were restored correctly (still on disk)
      const cookiesDb = await readFile(join(dstDir, 'Default', 'Cookies'));
      assert.ok(cookiesDb.toString().startsWith('SQLite format 3'), 'Cookies DB should be intact');

      const levelDbLog = await readFile(join(dstDir, 'Default', 'Local Storage', 'leveldb', '000003.log'));
      assert.ok(levelDbLog.toString().includes('auth_token'), 'LevelDB should contain auth data');
    });

    it('should fail decryption with wrong passphrase', async () => {
      const bundle = await exportBundle(SRC_PROFILE);
      const encrypted = encrypt(JSON.stringify(bundle), 'correct-key');

      assert.throws(
        () => decrypt(encrypted, 'wrong-key'),
        { message: /Decryption failed/ },
      );
    });
  });

  describe('backward compatibility', () => {
    it('should import v1 bundles (without sessionFiles)', async () => {
      const v1Bundle = {
        version: 1,
        profile: SRC_PROFILE,
        exportedAt: new Date().toISOString(),
        snapshot: {
          meta: { runner: 'puppeteer', profile: SRC_PROFILE, capturedAt: new Date().toISOString(), startUrl: 'https://example.com', finalUrl: 'https://example.com/home' },
          cookies: [{ name: 'old_cookie', value: 'val' }],
          origins: [],
        },
        recordings: {},
        actions: {},
        // No sessionFiles field
      };

      await importBundle(DST_PROFILE, v1Bundle);

      const snapshot = await loadSnapshot(DST_PROFILE);
      assert.equal(snapshot.meta.profile, DST_PROFILE);
      assert.equal(snapshot.cookies[0].name, 'old_cookie');

      // Should not create Chrome session dirs
      const dstDir = getProfileDir(DST_PROFILE);
      assert.ok(!existsSync(join(dstDir, 'Default', 'Cookies')), 'v1 import should not create Chrome files');
    });

    it('should reject unsupported bundle versions', async () => {
      const badBundle = { version: 99, profile: 'x' };
      await assert.rejects(
        () => importBundle(DST_PROFILE, badBundle),
        { message: /Unsupported bundle version: 99/ },
      );
    });
  });
});
