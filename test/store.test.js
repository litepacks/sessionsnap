import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';

// We need to override the BASE_DIR used by store.js.
// We'll test the module functions by importing and calling them,
// but for isolation we re-implement the key helpers with a temp dir.

import {
  getProfileDir,
  ensureProfileDir,
  getSnapshotPath,
  saveSnapshot,
  loadSnapshot,
} from '../src/store.js';

describe('store', () => {
  // Note: these tests use the real ~/.sessionsnap path via the module.
  // We use a unique profile name to avoid collisions.
  const testProfile = `__test_${Date.now()}_${Math.random().toString(36).slice(2)}`;

  afterEach(async () => {
    // Clean up the test profile directory
    const dir = getProfileDir(testProfile);
    try { await rm(dir, { recursive: true }); } catch {}
  });

  describe('getProfileDir', () => {
    it('should return a path containing the profile name', () => {
      const dir = getProfileDir(testProfile);
      assert.ok(dir.includes(testProfile));
      assert.ok(dir.includes('.sessionsnap'));
    });
  });

  describe('ensureProfileDir', () => {
    it('should create the directory and return its path', async () => {
      const dir = await ensureProfileDir(testProfile);
      assert.ok(existsSync(dir));
    });
  });

  describe('getSnapshotPath', () => {
    it('should return a path ending with snapshot.json', () => {
      const p = getSnapshotPath(testProfile);
      assert.ok(p.endsWith('snapshot.json'));
      assert.ok(p.includes(testProfile));
    });
  });

  describe('saveSnapshot / loadSnapshot', () => {
    it('should round-trip JSON data', async () => {
      const data = { meta: { runner: 'puppeteer' }, cookies: [{ name: 'a' }], origins: [] };
      await saveSnapshot(testProfile, data);
      const loaded = await loadSnapshot(testProfile);
      assert.deepStrictEqual(loaded, data);
    });
  });

  describe('loadSnapshot (missing profile)', () => {
    it('should throw when profile does not exist', async () => {
      await assert.rejects(
        () => loadSnapshot('__nonexistent_profile__'),
        { message: /Snapshot not found/ },
      );
    });
  });
});
