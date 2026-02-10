# sessionsnap

> **KISS — Keep It Simple, Stupid.**
>
> Authenticated browser sessions shouldn't require complex auth flows, token management, cookie injection hacks, or custom login scripts per site. Just open a browser, log in like a human, and let the tool save & reuse that session. That's it.

Capture and reuse authenticated browser sessions using **manual login**. Supports both Puppeteer and Playwright.

Designed for test automation, internal tooling, and any workflow that requires persistent authenticated sessions — without scraping, bot detection bypass, or fingerprint spoofing.

## Features

- **Human-in-the-loop** — You log in manually (CAPTCHA / 2FA friendly)
- **Persistent profiles** — Sessions saved to disk and reusable across runs
- **Auto-detect login completion** — URL and cookie heuristics
- **Session auto-update** — Session snapshot is refreshed when the browser closes
- **Automatic screenshots** — Captures a PNG after login and on session open
- **Action recording** — Inject a recorder to capture clicks, inputs, navigations
- **Action replay** — Replay recorded actions with configurable speed
- **Desktop viewport** — 1440×900 default for realistic rendering
- **Dual runner support** — Puppeteer (bundled) and Playwright (optional)
- **Works for any website** — SaaS dashboards, admin panels, internal tools

## Install

```bash
npm install
```

Puppeteer is included as a direct dependency. For Playwright support, install it separately:

```bash
npm install playwright
```

## CLI Usage

### Capture a session

Launch a headed browser, log in manually, and save the session:

```bash
sessionsnap capture <url> \
  --profile <name> \
  [--runner puppeteer|playwright] \
  [--out <file>] \
  [--wait <minutes>] \
  [--record]
```

`--runner` defaults to `puppeteer` since it is bundled as a direct dependency.

**Example:**

```bash
sessionsnap capture https://app.acmecorp.io/login --profile acme
```

The tool will:
1. Open a headed browser (1440×900 viewport)
2. Navigate to the URL
3. Wait for you to log in manually
4. Detect login completion (URL no longer contains `login`/`signin`/`auth`, or cookie count increases)
5. Take a screenshot of the post-login state
6. Capture cookies and save a session snapshot

### Open a URL with a saved session

```bash
sessionsnap open <url> \
  --profile <name> \
  [--runner puppeteer|playwright] \
  [--record]
```

**Example:**

```bash
sessionsnap open https://app.acmecorp.io/dashboard --profile acme
```

When you close the browser, the session snapshot is automatically updated with the latest cookies.

### List all profiles

```bash
sessionsnap list [--json]
```

Shows all saved profiles with a summary: runner, URL, relative date, screenshot/recording counts.

**Example output:**

```
[sessionsnap] 2 profile(s) found:

  acme     [puppeteer]  https://app.acmecorp.io/dashboard  (2h ago)  📸 3  🔴 2
  staging  [playwright]  https://staging.acmecorp.io/home   (1d ago)  📸 1
```

Use `--json` for machine-readable output (useful for scripting).

### Show profile status

```bash
sessionsnap status --profile <name>
```

Prints profile details including directory path, session metadata, cookie/origin counts, and a list of saved screenshots and recordings.

**Example output:**

```
Profile:      acme
Directory:    /Users/you/.sessionsnap/profiles/acme
Runner:       puppeteer
Captured at:  2026-02-09T12:00:00.000Z
Updated at:   2026-02-09T12:05:00.000Z
Start URL:    https://app.acmecorp.io/login
Final URL:    https://app.acmecorp.io/dashboard
Cookies:      12
Origins:      0
Screenshots:
  - capture-2026-02-09T12-00-00-000Z.png
  - open-2026-02-09T12-05-00-000Z.png
Recordings:
  - actions-capture-2026-02-09T12-00-00-000Z.json
```

## Snapshot Format

```json
{
  "meta": {
    "runner": "puppeteer",
    "profile": "acme",
    "capturedAt": "2026-02-09T12:00:00.000Z",
    "startUrl": "https://app.acmecorp.io/login",
    "finalUrl": "https://app.acmecorp.io/dashboard"
  },
  "cookies": [
    {
      "name": "session_token",
      "value": "abc123",
      "domain": ".acmecorp.io",
      "path": "/",
      "expires": 1700000000,
      "httpOnly": true,
      "secure": true,
      "sameSite": "Lax"
    }
  ],
  "origins": []
}
```

After using `open`, an `updatedAt` field is added to `meta`.

## Screenshots

Screenshots are automatically saved to the profile directory on every `capture` and `open` command:

```
~/.sessionsnap/profiles/acme/
  snapshot.json
  capture-2026-02-09T12-00-00-000Z.png
  open-2026-02-09T12-05-00-000Z.png
```

- **capture** — taken right after login is detected
- **open** — taken after the page loads with the saved session

## Action Recording

Use `--record` on `capture` or `open` to inject a lightweight recorder into the page. It captures 11 action types:

| Action | What it records | Replay |
|--------|----------------|--------|
| **click** | selector, tag, text, coordinates | CSS selector → text → coordinates fallback |
| **dblclick** | selector, tag, text, coordinates | Same 3-tier fallback as click |
| **hover** | selector, tag, text | `page.hover(selector)` with text fallback |
| **input** | selector, value (passwords masked) | Clear + type / fill |
| **select** | selector, selected value & text | `page.select` / `selectOption` |
| **checkbox** | selector, checked state, type (checkbox/radio) | Smart toggle (checks current state) |
| **keydown** | key, combo (Ctrl/Meta/Alt+key), selector | `page.keyboard.press` with modifiers |
| **submit** | form selector, action, method | `form.requestSubmit()` / Enter fallback |
| **scroll** | scrollX, scrollY, scrollHeight, viewportHeight | `window.scrollTo(x, y)` |
| **file** | selector, file names, file count | Log only (cannot replay file selection) |
| **navigation** | from/to URLs (SPA & traditional) | `page.goto(url)` |

Noise reduction: hover is debounced (200ms, interactive elements only), scroll is debounced (400ms), keydown only captures special keys (Enter/Escape/Tab/arrows/F-keys) and modifier combos (Ctrl+key, Meta+key).

Recorded actions are saved as timestamped JSON files in the profile directory:

```
~/.sessionsnap/profiles/acme/
  actions-capture-2026-02-09T12-00-00-000Z.json
  actions-open-2026-02-09T12-05-00-000Z.json
```

**Example:**

```bash
sessionsnap capture https://app.acmecorp.io/login --profile acme --record
```

### Replaying actions

Replay a previously recorded session:

```bash
sessionsnap replay \
  --profile <name> \
  [--runner puppeteer|playwright] \
  [--file <actions-file>] \
  [--speed <multiplier>] \
  [--headless] \
  [--bail]
```

**Examples:**

```bash
# Replay the latest recording at normal speed
sessionsnap replay --profile acme

# Replay at 2x speed
sessionsnap replay --profile acme --speed 2

# Replay a specific recording file
sessionsnap replay --profile acme --file actions-capture-2026-02-09T12-00-00-000Z.json

# Replay in headless mode (no visible browser)
sessionsnap replay --profile acme --headless

# Fail fast — stop on first failure (exit code 1)
sessionsnap replay --profile acme --bail
```

The replayer:
1. Launches a browser with the saved session profile
2. Navigates to the starting URL from the recording
3. Executes each action in order (click, dblclick, hover, type, select, checkbox, keydown, submit, scroll, navigate)
4. Uses real timing from the recording (clamped to 50ms–5s per action)
5. Takes a screenshot after replay completes
6. Password fields are skipped during replay for security

#### Error handling

By default, replay is **fault-tolerant**. If an individual action fails (element not found, timeout, etc.), it is logged as `FAILED` and the replay **continues with the next action** — the whole flow does not crash.

Use `--bail` for **fail-fast** mode: the replay stops immediately on the first failure and exits with code `1`. This is useful in CI/CD pipelines or when you need strict action accuracy.

For click actions, there is a 3-step fallback strategy:
1. **CSS selector** — tries the recorded selector (2s timeout)
2. **Text content** — searches all visible elements for matching text
3. **Coordinates** — clicks at the recorded x/y position

If all three strategies fail, the action is logged as `FAILED` and skipped.

```
[sessionsnap] [1/5] click: #submit-btn "Submit"
[sessionsnap] [2/5] click FAILED: Element not found: #old-selector (text: "Gone")
[sessionsnap] [3/5] input: input[name="email"] → "user@example.com"
[sessionsnap] [4/5] navigation: /login → /dashboard
[sessionsnap] [5/5] click: a[href="/settings"] "Settings"
[sessionsnap] Replay complete.
```

Each action entry includes a `type`, `timestamp`, `url`, and type-specific fields:

```json
[
  { "type": "click", "selector": "#login-button", "tag": "button", "text": "Sign In", "x": 720, "y": 450 },
  { "type": "dblclick", "selector": ".cell", "tag": "td", "text": "Edit me", "x": 300, "y": 200 },
  { "type": "hover", "selector": "nav > .dropdown", "tag": "button", "text": "Menu" },
  { "type": "input", "selector": "input[name=\"email\"]", "tag": "input", "inputType": "email", "value": "user@example.com" },
  { "type": "checkbox", "selector": "input[name=\"remember\"]", "inputType": "checkbox", "checked": true },
  { "type": "keydown", "key": "Escape", "combo": "Escape", "selector": ".modal", "tag": "div" },
  { "type": "scroll", "scrollX": 0, "scrollY": 800, "scrollHeight": 3200, "viewportHeight": 900 },
  { "type": "file", "selector": "input[type=\"file\"]", "fileNames": ["photo.jpg"], "fileCount": 1 },
  { "type": "navigation", "from": "/login", "to": "/dashboard" }
]
```

## Project Structure

```
sessionsnap/
  bin/
    sessionsnap.js          # CLI entry point
  src/
    core/
      snapshot.js           # Canonical session format & normalization
      heuristics.js         # Login detection logic (URL + cookie polling)
      recorder.js           # Injected script for recording user actions
      replayer.js           # Replay engine for recorded actions
    puppeteer/
      capture.js            # Capture session via CDP
      open.js               # Open URL with saved profile + update on close
      replay.js             # Replay recorded actions via Puppeteer
    playwright/
      capture.js            # Capture session via storageState
      open.js               # Open URL with saved profile + update on close
      replay.js             # Replay recorded actions via Playwright
    store.js                # Profile directory & JSON I/O
  test/
    store.test.js
    snapshot.test.js
    heuristics.test.js
    cli.test.js
  package.json
```

## Testing

```bash
npm test
```

Uses the Node.js built-in test runner (`node:test`). No additional test dependencies required.

## License

MIT
