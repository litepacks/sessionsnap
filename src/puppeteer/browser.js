import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/**
 * Find Chrome/Chromium executable path on the system.
 * Returns the path or null if not found.
 */
export function findChromeExecutable() {
  const platform = process.platform;
  
  // Common Chrome/Chromium paths
  const possiblePaths = [];
  
  if (platform === 'darwin') {
    // macOS
    possiblePaths.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      process.env.CHROME_PATH
    );
  } else if (platform === 'linux') {
    // Linux
    possiblePaths.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      process.env.CHROME_PATH
    );
  } else if (platform === 'win32') {
    // Windows
    const programFiles = [
      process.env.PROGRAMFILES,
      process.env['PROGRAMFILES(X86)'],
      process.env.LOCALAPPDATA,
    ].filter(Boolean);
    
    for (const pf of programFiles) {
      possiblePaths.push(
        `${pf}\\Google\\Chrome\\Application\\chrome.exe`,
        `${pf}\\Chromium\\Application\\chrome.exe`
      );
    }
    
    // Also check common user install location
    if (process.env.LOCALAPPDATA) {
      possiblePaths.push(
        `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env.LOCALAPPDATA}\\Chromium\\Application\\chrome.exe`
      );
    }
    
    possiblePaths.push(process.env.CHROME_PATH);
  }
  
  // Filter out undefined/null values and check if file exists
  for (const path of possiblePaths) {
    if (path && existsSync(path)) {
      return path;
    }
  }
  
  // Try to find via command line (works on macOS and Linux)
  if (platform === 'darwin') {
    // macOS: use mdfind to find Chrome.app, then construct executable path
    try {
      const result = execSync('mdfind "kMDItemCFBundleIdentifier == \'com.google.Chrome\'"', { 
        encoding: 'utf8', 
        stdio: 'pipe',
        maxBuffer: 1024 * 1024 // 1MB buffer
      }).trim().split('\n')[0]; // Get first result
      
      if (result && result.endsWith('.app')) {
        const executablePath = `${result}/Contents/MacOS/Google Chrome`;
        if (existsSync(executablePath)) {
          return executablePath;
        }
      }
    } catch {
      // mdfind failed, continue to next method
    }
  } else if (platform === 'linux') {
    // Linux: try which commands
    const commands = ['which google-chrome', 'which chromium', 'which chromium-browser'];
    for (const cmd of commands) {
      try {
        const result = execSync(cmd, { encoding: 'utf8', stdio: 'pipe' }).trim();
        if (result && existsSync(result)) {
          return result;
        }
      } catch {
        // Command failed, try next
      }
    }
  }
  
  return null;
}

/**
 * Get Chrome executable path, throwing an error if not found.
 */
export function getChromeExecutable() {
  const path = findChromeExecutable();
  if (!path) {
    throw new Error(
      'Chrome/Chromium not found. Please install Chrome or set CHROME_PATH environment variable.\n' +
      '  macOS: brew install --cask google-chrome\n' +
      '  Linux: sudo apt-get install google-chrome-stable\n' +
      '  Or set CHROME_PATH=/path/to/chrome'
    );
  }
  return path;
}

/**
 * Build Chrome launch arguments.
 * Adds --no-sandbox automatically in Docker/CI environments.
 *
 * @param {{ width: number, height: number }} viewport
 * @param {{ fullscreen?: boolean }} [opts]
 * @returns {string[]}
 */
export function getChromeArgs(viewport, opts = {}) {
  const args = [];

  if (opts.fullscreen) {
    args.push('--start-fullscreen');
  } else {
    args.push(`--window-size=${viewport.width},${viewport.height}`);
  }

  // Detect Docker / CI and add --no-sandbox (required for headless Chrome in containers)
  const inDocker = existsSync('/.dockerenv');
  const inCI = !!process.env.CI;
  const forceNoSandbox = !!process.env.SESSIONSNAP_NO_SANDBOX;

  if (inDocker || inCI || forceNoSandbox) {
    args.push('--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage');
  }

  return args;
}

/**
 * Launch a Puppeteer browser with the given profile.
 * Handles Chrome discovery, error reporting, and first-page retrieval.
 *
 * @param {string} profile - Profile name
 * @param {{ headless?: boolean, fullscreen?: boolean }} [opts]
 * @returns {Promise<{ browser: object, page: object, userDataDir: string }>}
 */
export async function launchBrowser(profile, opts = {}) {
  const { ensureProfileDir, DEFAULT_VIEWPORT } = await import('../store.js');
  const puppeteer = await import('puppeteer-core');
  const userDataDir = await ensureProfileDir(profile);

  let executablePath;
  try {
    executablePath = getChromeExecutable();
    console.log(`[sessionsnap] Using Chrome: ${executablePath}`);
  } catch (err) {
    console.error(`[sessionsnap] Error: ${err.message}`);
    throw err;
  }

  const headless = opts.headless ?? false;
  const fullscreen = opts.fullscreen ?? false;

  console.log(`[sessionsnap] Launching browser (Puppeteer${headless ? ', headless' : ''}${fullscreen ? ', fullscreen' : ''})...`);

  let browser;
  try {
    browser = await puppeteer.default.launch({
      headless,
      executablePath,
      userDataDir,
      defaultViewport: fullscreen ? null : DEFAULT_VIEWPORT,
      args: getChromeArgs(DEFAULT_VIEWPORT, { fullscreen }),
    });
  } catch (err) {
    console.error(`[sessionsnap] Failed to launch browser: ${err.message}`);
    console.error(`[sessionsnap] Chrome path: ${executablePath}`);
    console.error(`[sessionsnap] Make sure Chrome is installed and the path is correct.`);
    throw err;
  }

  const page = (await browser.pages())[0] ?? await browser.newPage();
  return { browser, page, userDataDir };
}
