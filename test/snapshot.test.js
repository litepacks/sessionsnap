import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSnapshot,
  updateSnapshot,
  normalizePuppeteerCookies,
  normalizePlaywrightState,
} from '../src/core/snapshot.js';

describe('snapshot', () => {
  describe('createSnapshot', () => {
    it('should produce canonical format with all fields', () => {
      const snap = createSnapshot({
        runner: 'puppeteer',
        profile: 'test',
        startUrl: 'https://example.com/login',
        finalUrl: 'https://example.com/dashboard',
        cookies: [{ name: 'sid', value: '123' }],
        origins: [],
      });

      assert.ok(snap.meta);
      assert.equal(snap.meta.runner, 'puppeteer');
      assert.equal(snap.meta.profile, 'test');
      assert.equal(snap.meta.startUrl, 'https://example.com/login');
      assert.equal(snap.meta.finalUrl, 'https://example.com/dashboard');
      assert.ok(Array.isArray(snap.cookies));
      assert.ok(Array.isArray(snap.origins));
    });

    it('should include a valid ISO capturedAt date', () => {
      const snap = createSnapshot({
        runner: 'playwright',
        profile: 'x',
        startUrl: 'http://a.com',
        finalUrl: 'http://a.com',
        cookies: [],
        origins: [],
      });

      const parsed = new Date(snap.meta.capturedAt);
      assert.ok(!isNaN(parsed.getTime()), 'capturedAt should be valid ISO date');
    });

    it('should default cookies and origins to empty arrays', () => {
      const snap = createSnapshot({
        runner: 'puppeteer',
        profile: 'empty',
        startUrl: 'http://a.com',
        finalUrl: 'http://a.com',
      });

      assert.deepStrictEqual(snap.cookies, []);
      assert.deepStrictEqual(snap.origins, []);
    });
  });

  describe('updateSnapshot', () => {
    it('should add updatedAt and replace cookies', () => {
      const existing = createSnapshot({
        runner: 'puppeteer',
        profile: 'test',
        startUrl: 'http://a.com',
        finalUrl: 'http://a.com',
        cookies: [{ name: 'old' }],
        origins: [],
      });

      const updated = updateSnapshot(existing, {
        cookies: [{ name: 'new' }],
      });

      assert.ok(updated.meta.updatedAt);
      assert.ok(!isNaN(new Date(updated.meta.updatedAt).getTime()));
      assert.equal(updated.cookies[0].name, 'new');
      assert.equal(updated.meta.capturedAt, existing.meta.capturedAt);
    });

    it('should keep existing cookies when not provided', () => {
      const existing = createSnapshot({
        runner: 'playwright',
        profile: 'test',
        startUrl: 'http://a.com',
        finalUrl: 'http://a.com',
        cookies: [{ name: 'keep' }],
        origins: [{ origin: 'http://a.com', localStorage: [] }],
      });

      const updated = updateSnapshot(existing, {});
      assert.deepStrictEqual(updated.cookies, existing.cookies);
      assert.deepStrictEqual(updated.origins, existing.origins);
    });
  });

  describe('normalizePuppeteerCookies', () => {
    it('should map CDP cookie fields', () => {
      const cdp = [{
        name: 'sid',
        value: 'abc',
        domain: '.example.com',
        path: '/',
        expires: 1700000000,
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      }];

      const result = normalizePuppeteerCookies(cdp);
      assert.equal(result.length, 1);
      assert.equal(result[0].name, 'sid');
      assert.equal(result[0].domain, '.example.com');
      assert.equal(result[0].sameSite, 'Lax');
    });

    it('should default sameSite to None when missing', () => {
      const cdp = [{ name: 'x', value: 'y', domain: '.a.com', path: '/', expires: 0, httpOnly: false, secure: false }];
      const result = normalizePuppeteerCookies(cdp);
      assert.equal(result[0].sameSite, 'None');
    });
  });

  describe('normalizePlaywrightState', () => {
    it('should extract cookies and origins from storageState', () => {
      const state = {
        cookies: [
          { name: 'tok', value: '123', domain: '.site.com', path: '/', expires: 99, httpOnly: false, secure: true, sameSite: 'Strict' },
        ],
        origins: [
          { origin: 'https://site.com', localStorage: [{ name: 'key', value: 'val' }] },
        ],
      };

      const { cookies, origins } = normalizePlaywrightState(state);
      assert.equal(cookies.length, 1);
      assert.equal(cookies[0].name, 'tok');
      assert.equal(origins.length, 1);
      assert.equal(origins[0].origin, 'https://site.com');
      assert.equal(origins[0].localStorage[0].name, 'key');
    });

    it('should handle empty storageState', () => {
      const { cookies, origins } = normalizePlaywrightState({});
      assert.deepStrictEqual(cookies, []);
      assert.deepStrictEqual(origins, []);
    });
  });
});
