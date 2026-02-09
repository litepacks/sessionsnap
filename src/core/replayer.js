/**
 * Replay engine — executes recorded actions on a live page.
 * Works with both Puppeteer and Playwright through a unified interface.
 */

const DEFAULT_ACTION_DELAY = 500; // ms between actions

/**
 * Replay a list of recorded actions on the given page.
 *
 * @param {object} page - Puppeteer or Playwright page instance
 * @param {Array} actions - Array of recorded action objects
 * @param {object} options
 * @param {'puppeteer'|'playwright'} options.runner
 * @param {number} [options.speed=1] - Playback speed multiplier (2 = 2x faster)
 * @param {function} [options.onAction] - Callback after each action: (action, index, total) => void
 */
export async function replayActions(page, actions, { runner, speed = 1, bail = false, onAction } = {}) {
  if (!actions || actions.length === 0) {
    console.log('[sessionsnap] No actions to replay.');
    return;
  }

  const baseDelay = DEFAULT_ACTION_DELAY / speed;
  console.log(`[sessionsnap] Replaying ${actions.length} actions (speed: ${speed}x${bail ? ', bail on failure' : ''})...`);

  let failed = 0;

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];

    // Calculate delay from timestamps if available
    let delay = baseDelay;
    if (i > 0 && actions[i].timestamp && actions[i - 1].timestamp) {
      const realDelay = actions[i].timestamp - actions[i - 1].timestamp;
      delay = Math.min(Math.max(realDelay / speed, 50), 5000); // clamp 50ms–5s
    }

    await sleep(delay);

    try {
      await executeAction(page, action, runner);
      if (onAction) onAction(action, i, actions.length);
      console.log(`[sessionsnap] [${i + 1}/${actions.length}] ${action.type}: ${describeAction(action)}`);
    } catch (err) {
      failed++;
      console.log(`[sessionsnap] [${i + 1}/${actions.length}] ${action.type} FAILED: ${err.message}`);
      if (bail) {
        console.log(`[sessionsnap] Bail: stopping replay due to failure at action ${i + 1}.`);
        return { completed: i, failed, total: actions.length, bailedAt: i + 1 };
      }
    }
  }

  console.log(`[sessionsnap] Replay complete. ${failed > 0 ? `(${failed} failed)` : ''}`);
  return { completed: actions.length, failed, total: actions.length, bailedAt: null };
}

async function executeAction(page, action, runner) {
  switch (action.type) {
    case 'click':
      await executeClick(page, action, runner);
      break;
    case 'input':
      await executeInput(page, action, runner);
      break;
    case 'select':
      await executeSelect(page, action, runner);
      break;
    case 'submit':
      await executeSubmit(page, action, runner);
      break;
    case 'navigation':
      await executeNavigation(page, action, runner);
      break;
    default:
      console.log(`[sessionsnap] Unknown action type: ${action.type}`);
  }
}

async function executeClick(page, action, runner) {
  // Strategy 1: CSS selector
  try {
    if (runner === 'puppeteer') {
      await page.waitForSelector(action.selector, { timeout: 2000 });
      await page.click(action.selector);
      return;
    } else {
      await page.locator(action.selector).first().click({ timeout: 2000 });
      return;
    }
  } catch { /* selector failed, try next strategy */ }

  // Strategy 2: find element by text content
  if (action.text && action.text.trim()) {
    try {
      const clicked = await page.evaluate((text) => {
        // Search all visible elements for matching text
        const candidates = document.querySelectorAll('a, button, div, span, li, td, th, label, p, h1, h2, h3, h4, h5, h6');
        for (const el of candidates) {
          const elText = (el.innerText || '').trim();
          if (elText === text || elText.startsWith(text.slice(0, 30))) {
            // Verify element is visible
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              el.click();
              return true;
            }
          }
        }
        return false;
      }, action.text.trim());
      if (clicked) return;
    } catch { /* text search failed, try next strategy */ }
  }

  // Strategy 3: click by coordinates
  if (action.x != null && action.y != null) {
    await page.mouse.click(action.x, action.y);
    return;
  }

  throw new Error(`Element not found: ${action.selector} (text: "${action.text || ''}")`);
}

async function executeInput(page, action, runner) {
  if (action.value === '***') {
    console.log(`[sessionsnap]   Skipping password field: ${action.selector}`);
    return;
  }

  if (runner === 'puppeteer') {
    await page.waitForSelector(action.selector, { timeout: 3000 });
    // Clear existing value then type
    await page.click(action.selector, { clickCount: 3 });
    await page.type(action.selector, action.value);
  } else {
    const locator = page.locator(action.selector).first();
    await locator.fill(action.value, { timeout: 3000 });
  }
}

async function executeSelect(page, action, runner) {
  if (runner === 'puppeteer') {
    await page.waitForSelector(action.selector, { timeout: 3000 });
    await page.select(action.selector, action.value);
  } else {
    await page.locator(action.selector).first().selectOption(action.value, { timeout: 3000 });
  }
}

async function executeSubmit(page, action, runner) {
  // Try to submit the form by clicking a submit button or dispatching submit event
  try {
    if (runner === 'puppeteer') {
      await page.evaluate((sel) => {
        const form = document.querySelector(sel);
        if (form) form.requestSubmit();
      }, action.selector);
    } else {
      await page.evaluate((sel) => {
        const form = document.querySelector(sel);
        if (form) form.requestSubmit();
      }, action.selector);
    }
  } catch {
    // Try pressing Enter on the last focused element as fallback
    await page.keyboard.press('Enter');
  }
}

async function executeNavigation(page, action, runner) {
  if (action.to) {
    try {
      if (runner === 'puppeteer') {
        await page.goto(action.to, { waitUntil: 'domcontentloaded', timeout: 10000 });
      } else {
        await page.goto(action.to, { waitUntil: 'domcontentloaded', timeout: 10000 });
      }
    } catch {
      console.log(`[sessionsnap]   Navigation to ${action.to} timed out, continuing...`);
    }
  }
}

function describeAction(action) {
  switch (action.type) {
    case 'click':
      return `${action.selector}${action.text ? ' "' + action.text.slice(0, 30) + '"' : ''}`;
    case 'input':
      return `${action.selector} → ${action.value === '***' ? '(password)' : '"' + action.value.slice(0, 30) + '"'}`;
    case 'select':
      return `${action.selector} → "${action.text || action.value}"`;
    case 'submit':
      return `${action.selector} [${action.method}]`;
    case 'navigation':
      return `${action.from} → ${action.to}`;
    default:
      return JSON.stringify(action);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
