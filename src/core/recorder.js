/**
 * Action Recorder — injects a script into the page that captures user actions
 * and sends them immediately to Node.js via page.exposeFunction.
 *
 * Uses css-selector-generator (https://github.com/fczbkk/css-selector-generator)
 * for robust, unique CSS selector generation.
 *
 * CRITICAL: Actions are written to disk IMMEDIATELY using writeFileSync.
 * This ensures no data loss even on Ctrl+C, SIGINT, or abrupt process exit.
 */

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// Load the UMD bundle of css-selector-generator to inject into pages.
// createRequire uses the "require" condition in package.json exports,
// which resolves to the UMD build (build/index.js).
const require = createRequire(import.meta.url);
const cssSelectorGeneratorPath = require.resolve('css-selector-generator');
const CSS_SELECTOR_GENERATOR_LIB = readFileSync(cssSelectorGeneratorPath, 'utf-8');

// The script injected into every page document.
const INJECTED_SCRIPT = `
(function() {
  if (window.__sessionsnap_recorder_active) return;
  window.__sessionsnap_recorder_active = true;

  // css-selector-generator is available as window.CssSelectorGenerator.getCssSelector

  // Walk up from the raw target to the nearest interactive/identifiable element
  var INTERACTIVE = ['A','BUTTON','INPUT','TEXTAREA','SELECT','LABEL','FORM','DETAILS','SUMMARY'];
  function closestUseful(el) {
    var cur = el;
    for (var i = 0; i < 5 && cur && cur !== document.body; i++) {
      if (INTERACTIVE.indexOf(cur.tagName) !== -1) return cur;
      if (cur.id) return cur;
      if (cur.getAttribute && (cur.getAttribute('data-testid') || cur.getAttribute('data-test') || cur.getAttribute('data-cy'))) return cur;
      if (cur.getAttribute && cur.getAttribute('role')) return cur;
      cur = cur.parentElement;
    }
    return el;
  }

  // CSS-in-JS blacklist patterns
  var cssInJsBlacklist = [
    /^\\.(css|sc|emotion|styled|tw|svelte)-/,
    /^\\.[a-z]{1,3}[A-Z][a-zA-Z]{2,}$/,
    /^\\.[a-f0-9]{5,}$/i,
    /^\\._/,
  ];

  function getSelector(el) {
    if (!el || !el.tagName) return 'unknown';

    // Walk up to a meaningful element
    var useful = closestUseful(el);

    try {
      if (typeof CssSelectorGenerator !== 'undefined' && CssSelectorGenerator.getCssSelector) {
        return CssSelectorGenerator.getCssSelector(useful, {
          selectors: ['id', 'attribute', 'class', 'tag', 'nthoftype'],
          blacklist: cssInJsBlacklist,
          whitelist: [
            /^#/,                      // IDs
            /data-testid/,             // test IDs
            /data-test/,
            /data-cy/,
            /\\[name=/,                 // name attributes
            /\\[aria-label=/,           // accessibility
            /\\[role=/,
            /\\[href=/,                 // links
            /\\[placeholder=/,          // inputs
          ],
          combineWithinSelector: true,
          combineBetweenSelectors: true,
          includeTag: false,
          maxCombinations: 50,
          maxCandidates: 10,
        });
      }
    } catch (e) {
      // library failed — use basic fallback
    }

    // Fallback: tag name
    return useful.tagName.toLowerCase();
  }

  function send(action) {
    action.timestamp = Date.now();
    action.url = location.href;
    try {
      if (typeof window.__sessionsnap_push === 'function') {
        window.__sessionsnap_push(JSON.stringify(action));
      }
    } catch (e) {
      // silently ignore if binding is not yet available
    }
  }

  // --- Click ---
  document.addEventListener('click', function(e) {
    var el = e.target;
    send({
      type: 'click',
      selector: getSelector(el),
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || '').slice(0, 100).trim(),
      x: e.clientX,
      y: e.clientY,
    });
  }, true);

  // --- Input (debounced 500ms per element) ---
  var inputTimers = new WeakMap();
  document.addEventListener('input', function(e) {
    var el = e.target;
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      if (inputTimers.has(el)) clearTimeout(inputTimers.get(el));
      inputTimers.set(el, setTimeout(function() {
        send({
          type: 'input',
          selector: getSelector(el),
          tag: el.tagName.toLowerCase(),
          inputType: el.type || '',
          value: el.type === 'password' ? '***' : el.value,
        });
      }, 500));
    }
  }, true);

  // --- Select change ---
  document.addEventListener('change', function(e) {
    var el = e.target;
    if (el.tagName === 'SELECT') {
      send({
        type: 'select',
        selector: getSelector(el),
        value: el.value,
        text: (el.options[el.selectedIndex] || {}).text || '',
      });
    }
  }, true);

  // --- Form submit ---
  document.addEventListener('submit', function(e) {
    var form = e.target;
    send({
      type: 'submit',
      selector: getSelector(form),
      action: form.action || '',
      method: form.method || 'get',
    });
  }, true);

  // --- SPA navigation tracking ---
  var lastUrl = location.href;
  function checkNav() {
    if (location.href !== lastUrl) {
      send({ type: 'navigation', from: lastUrl, to: location.href });
      lastUrl = location.href;
    }
  }
  var target = document.body || document.documentElement;
  if (target) {
    var obs = new MutationObserver(checkNav);
    obs.observe(target, { childList: true, subtree: true });
  }
  window.addEventListener('popstate', checkNav);
  window.addEventListener('hashchange', checkNav);

  console.log('[sessionsnap] Action recorder active.');
})();
`;

// Full script to inject: library + recorder
const FULL_INJECT_SCRIPT = CSS_SELECTOR_GENERATOR_LIB + ';\n' + INJECTED_SCRIPT;

export function getInjectedScript() {
  return FULL_INJECT_SCRIPT;
}

function describeAction(action) {
  switch (action.type) {
    case 'click':
      return `click ${action.selector}${action.text ? ' "' + action.text.slice(0, 40) + '"' : ''}`;
    case 'input':
      return `input ${action.selector} → ${action.value === '***' ? '(password)' : '"' + String(action.value).slice(0, 30) + '"'}`;
    case 'select':
      return `select ${action.selector} → "${action.text || action.value}"`;
    case 'submit':
      return `submit ${action.selector}`;
    case 'navigation':
      return `navigate → ${action.to}`;
    default:
      return `${action.type}`;
  }
}

/**
 * Set up action recording on a page.
 *
 * Actions are immediately:
 *   1. Pushed to an in-memory array
 *   2. Written to disk with writeFileSync (crash-safe)
 *   3. Logged to the console in real-time
 *
 * @param {object} page - Puppeteer or Playwright page
 * @param {'puppeteer'|'playwright'} runner
 * @param {string} profileDir - Absolute path to the profile directory
 * @param {string} [label='capture'] - Label for the actions file
 * @returns {Promise<{ getActions: () => Array, filePath: string }>}
 */
export async function setupRecorder(page, runner, profileDir, label = 'capture') {
  const actions = [];

  // Create the actions file path upfront
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const filePath = join(profileDir, `actions-${label}-${ts}.json`);

  // Ensure profile dir exists (sync for safety)
  mkdirSync(profileDir, { recursive: true });

  // Write initial empty file so it exists even if no actions are recorded
  writeFileSync(filePath, '[]', 'utf-8');

  // 1. Expose the push callback — survives navigations
  await page.exposeFunction('__sessionsnap_push', (jsonStr) => {
    try {
      const action = JSON.parse(jsonStr);
      actions.push(action);

      // IMMEDIATELY write to disk — survives any crash/SIGINT/kill
      try {
        writeFileSync(filePath, JSON.stringify(actions, null, 2), 'utf-8');
      } catch { /* disk write failed — at least we have in-memory */ }

      // Real-time log
      const desc = describeAction(action);
      console.log(`[sessionsnap] 🔴 REC [${actions.length}] ${desc}`);
    } catch { /* malformed JSON — skip */ }
  });

  // 2. Register script for all future new-document events
  if (runner === 'puppeteer') {
    await page.evaluateOnNewDocument(FULL_INJECT_SCRIPT);
  } else {
    await page.context().addInitScript(FULL_INJECT_SCRIPT);
  }

  // 3. Inject into the current document right now
  await page.evaluate(FULL_INJECT_SCRIPT).catch(() => {});

  console.log(`[sessionsnap] Action recorder enabled. File: ${filePath}`);

  return {
    getActions() {
      return actions;
    },
    get count() {
      return actions.length;
    },
    filePath,
  };
}
