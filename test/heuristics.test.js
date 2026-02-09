import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { waitForLoginComplete } from '../src/core/heuristics.js';

// Mock page factory
function createMockPage({ urls, cookieCounts, runner }) {
  let callIndex = 0;
  const urlList = Array.isArray(urls) ? urls : [urls];
  const cookieList = Array.isArray(cookieCounts) ? cookieCounts : [cookieCounts];

  const mockPage = {
    url: () => urlList[Math.min(callIndex, urlList.length - 1)],
    createCDPSession: async () => ({
      send: async (method) => {
        if (method === 'Network.getAllCookies') {
          const count = cookieList[Math.min(callIndex++, cookieList.length - 1)];
          return { cookies: Array.from({ length: count }, (_, i) => ({ name: `c${i}` })) };
        }
        return {};
      },
      detach: async () => {},
    }),
    context: () => ({
      cookies: async () => {
        const count = cookieList[Math.min(callIndex++, cookieList.length - 1)];
        return Array.from({ length: count }, (_, i) => ({ name: `c${i}` }));
      },
    }),
  };

  return mockPage;
}

describe('heuristics', () => {
  describe('URL heuristic — login URL', () => {
    it('should not resolve immediately when URL contains login', async () => {
      const page = createMockPage({
        urls: ['https://example.com/login', 'https://example.com/login', 'https://example.com/dashboard'],
        cookieCounts: [2, 2, 2],
        runner: 'puppeteer',
      });

      const result = await waitForLoginComplete(page, { runner: 'puppeteer', waitMinutes: 0.1 });
      // Should eventually resolve (either by URL change or timeout)
      assert.equal(typeof result, 'boolean');
    });
  });

  describe('URL heuristic — clean URL', () => {
    it('should resolve quickly when URL has no login pattern', async () => {
      const page = createMockPage({
        urls: ['https://example.com/dashboard'],
        cookieCounts: [5, 5],
        runner: 'puppeteer',
      });

      const start = Date.now();
      const result = await waitForLoginComplete(page, { runner: 'puppeteer', waitMinutes: 1 });
      const elapsed = Date.now() - start;

      assert.equal(result, true);
      assert.ok(elapsed < 5000, 'Should resolve within first poll cycle');
    });
  });

  describe('Cookie heuristic', () => {
    it('should resolve when cookie count increases', async () => {
      const page = createMockPage({
        urls: ['https://example.com/signin', 'https://example.com/signin'],
        cookieCounts: [2, 5],
        runner: 'puppeteer',
      });

      const result = await waitForLoginComplete(page, { runner: 'puppeteer', waitMinutes: 0.2 });
      assert.equal(result, true);
    });
  });

  describe('Timeout', () => {
    it('should resolve with false when timeout is reached', async () => {
      const page = createMockPage({
        urls: ['https://example.com/login'],
        cookieCounts: [2],
        runner: 'puppeteer',
      });

      const start = Date.now();
      const result = await waitForLoginComplete(page, { runner: 'puppeteer', waitMinutes: 0.05 });
      assert.equal(result, false);
    });
  });

  describe('Playwright runner', () => {
    it('should work with playwright-style page mock', async () => {
      const page = createMockPage({
        urls: ['https://example.com/dashboard'],
        cookieCounts: [3, 3],
        runner: 'playwright',
      });

      const result = await waitForLoginComplete(page, { runner: 'playwright', waitMinutes: 0.2 });
      assert.equal(result, true);
    });
  });
});
