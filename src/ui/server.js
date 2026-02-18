/**
 * SessionSnap Web UI Server
 *
 * Lightweight HTTP server providing:
 *   - REST API for profile / recording / schema / annotation management
 *   - SSE-based replay streaming
 *   - Single-page application (Mithril.js + Tailwind CSS)
 */

import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { spawn, exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

import {
  listProfiles,
  loadSnapshot,
  getProfileDir,
  loadAnnotations,
  loadSchema,
  saveSchema,
  listNamedRecordings,
  listActionFiles,
  loadRecordingByName,
  loadActions,
  deleteProfile,
  deleteRecording,
  loadRuns,
  saveRun,
  getStats,
} from '../store.js';
import { extractSchema } from '../core/schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_PATH = join(__dirname, '..', '..', 'bin', 'sessionsnap.js');

// ─── Utilities ──────────────────────────────────────────

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = createNetServer();
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function collectBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf-8');
}

function openBrowser(url) {
  const cmd =
    process.platform === 'darwin'
      ? `open "${url}"`
      : process.platform === 'win32'
        ? `start "" "${url}"`
        : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function json(res, data, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  res.end(JSON.stringify(data));
}

/**
 * Match a URL pathname against a pattern with :param placeholders.
 * Returns an object of params or null if no match.
 */
function matchPath(pathname, pattern) {
  const pp = pattern.split('/');
  const up = pathname.split('/');
  if (pp.length !== up.length) return null;
  const params = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i].startsWith(':')) {
      params[pp[i].slice(1)] = decodeURIComponent(up[i]);
    } else if (pp[i] !== up[i]) {
      return null;
    }
  }
  return params;
}

// ─── API Handlers ───────────────────────────────────────

/** GET /api/profiles */
async function apiListProfiles(req, res) {
  const profiles = await listProfiles();
  const result = [];
  for (const name of profiles) {
    const entry = { name };
    try {
      const snap = await loadSnapshot(name);
      entry.runner = snap.meta?.runner;
      entry.capturedAt = snap.meta?.capturedAt;
      entry.updatedAt = snap.meta?.updatedAt;
      entry.startUrl = snap.meta?.startUrl;
      entry.finalUrl = snap.meta?.finalUrl;
      entry.fullscreen = snap.meta?.fullscreen || false;
      entry.cookies = snap.cookies?.length || 0;
      entry.origins = snap.origins?.length || 0;
    } catch {
      entry.snapshot = null;
    }
    try {
      const dir = getProfileDir(name);
      const files = await readdir(dir).catch(() => []);
      entry.screenshots = files.filter((f) => f.endsWith('.png')).length;
    } catch {
      entry.screenshots = 0;
    }
    try {
      const actionFiles = await listActionFiles(name);
      entry.recordings = actionFiles.length;
    } catch {
      entry.recordings = 0;
    }
    try {
      const runs = await loadRuns(name);
      entry.runCount = runs.length;
      entry.lastRun = runs.length > 0 ? runs[runs.length - 1] : null;
    } catch {
      entry.runCount = 0;
      entry.lastRun = null;
    }
    result.push(entry);
  }
  json(res, result);
}

/** GET /api/profiles/:name */
async function apiGetProfile(req, res, { name }) {
  const entry = { name };
  try {
    const snap = await loadSnapshot(name);
    entry.meta = snap.meta;
    entry.cookies = snap.cookies?.length || 0;
    entry.origins = snap.origins?.length || 0;
  } catch (err) {
    return json(res, { error: `Profile "${name}" not found: ${err.message}` }, 404);
  }
  try {
    const dir = getProfileDir(name);
    const files = await readdir(dir).catch(() => []);
    entry.screenshots = files.filter((f) => f.endsWith('.png')).sort();
  } catch {
    entry.screenshots = [];
  }
  try {
    entry.recordingFiles = await listActionFiles(name);
  } catch {
    entry.recordingFiles = [];
  }
  try {
    entry.annotations = (await loadAnnotations(name)).length;
  } catch {
    entry.annotations = 0;
  }
  try {
    entry.namedRecordings = await listNamedRecordings(name);
  } catch {
    entry.namedRecordings = [];
  }
  try {
    const runs = await loadRuns(name);
    entry.runCount = runs.length;
    entry.lastRun = runs.length > 0 ? runs[runs.length - 1] : null;
  } catch {
    entry.runCount = 0;
    entry.lastRun = null;
  }
  json(res, entry);
}

/** GET /api/profiles/:name/recordings */
async function apiListRecordings(req, res, { name }) {
  const named = await listNamedRecordings(name);
  const allFiles = await listActionFiles(name);
  const namedFileSet = new Set(named.map((r) => r.file));
  const result = [];

  for (const rec of named) {
    const entry = { ...rec, type: 'named' };
    try {
      const actions = await loadRecordingByName(name, rec.name);
      entry.actionCount = actions.length;
      const schema = await loadSchema(name, rec.name);
      entry.hasSchema = !!schema;
      entry.schemaFieldCount = schema?.fields?.length || 0;
    } catch {
      entry.actionCount = rec.actionCount || 0;
      entry.hasSchema = false;
      entry.schemaFieldCount = 0;
    }
    result.push(entry);
  }

  for (const file of allFiles) {
    if (namedFileSet.has(file)) continue;
    const entry = { file, name: null, type: 'unnamed' };
    try {
      const actions = await loadActions(name, file);
      entry.actionCount = actions.length;
    } catch {
      entry.actionCount = 0;
    }
    result.push(entry);
  }

  json(res, result);
}

/** GET /api/profiles/:name/recordings/:rec/actions */
async function apiGetActions(req, res, { name, rec }) {
  try {
    let actions;
    try {
      actions = await loadRecordingByName(name, rec);
    } catch {
      actions = await loadActions(name, rec);
    }
    json(res, actions);
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** GET /api/profiles/:name/recordings/:rec/schema */
async function apiGetSchema(req, res, { name, rec }) {
  try {
    let schema = await loadSchema(name, rec);
    if (!schema) {
      let actions;
      try {
        actions = await loadRecordingByName(name, rec);
      } catch {
        actions = await loadActions(name, rec);
      }
      schema = extractSchema(actions, rec, { locale: 'en' });
      await saveSchema(name, rec, schema);
    }
    json(res, schema);
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** PUT /api/profiles/:name/recordings/:rec/schema */
async function apiUpdateSchema(req, res, { name, rec }) {
  try {
    const schema = JSON.parse(await collectBody(req));
    await saveSchema(name, rec, schema);
    json(res, { success: true });
  } catch (err) {
    json(res, { error: err.message }, 400);
  }
}

/** GET /api/profiles/:name/annotations */
async function apiGetAnnotations(req, res, { name }) {
  try {
    const annotations = await loadAnnotations(name);
    json(res, annotations);
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** GET /api/profiles/:name/screenshots */
async function apiListScreenshots(req, res, { name }) {
  try {
    const dir = getProfileDir(name);
    const files = await readdir(dir);
    json(res, files.filter((f) => f.endsWith('.png')).sort());
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** DELETE /api/profiles/:name */
async function apiDeleteProfile(req, res, { name }) {
  try {
    await deleteProfile(name);
    json(res, { success: true });
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** DELETE /api/profiles/:name/recordings/:rec */
async function apiDeleteRecording(req, res, { name, rec }) {
  try {
    await deleteRecording(name, rec);
    json(res, { success: true });
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** DELETE /api/profiles/:name/screenshots/:file */
async function apiDeleteScreenshot(req, res, { name, file }) {
  if (file.includes('..') || file.includes('/') || file.includes('\\')) {
    return json(res, { error: 'Invalid filename' }, 400);
  }
  try {
    const filePath = join(getProfileDir(name), file);
    await unlink(filePath);
    json(res, { success: true });
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** GET /api/profiles/:name/runs */
async function apiGetRuns(req, res, { name }) {
  try {
    const runs = await loadRuns(name);
    json(res, runs);
  } catch (err) {
    json(res, { error: err.message }, 404);
  }
}

/** GET /files/:name/:file — serve profile files (screenshots etc.) */
async function apiServeFile(req, res, { name, file }) {
  if (file.includes('..') || file.includes('/') || file.includes('\\')) {
    res.writeHead(400);
    return res.end('Invalid filename');
  }
  try {
    const data = await readFile(join(getProfileDir(name), file));
    const ext = file.split('.').pop().toLowerCase();
    const types = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', json: 'application/json' };
    res.writeHead(200, {
      'Content-Type': types[ext] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=60',
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

/** POST /api/profiles/:name/recordings/:rec/replay — SSE stream */
async function apiReplay(req, res, { name, rec }) {
  let tempFile = null;
  try {
    const opts = JSON.parse(await collectBody(req));

    // Detect named vs unnamed recording
    const named = await listNamedRecordings(name);
    const isNamed = named.some((r) => r.name === rec);

    const args = ['replay', '--profile', name];
    if (isNamed) {
      args.push('--name', rec);
    } else {
      args.push('--file', rec);
    }

    if (opts.speed && opts.speed !== 1) args.push('--speed', String(opts.speed));
    if (opts.headless) args.push('--headless');
    if (opts.bail) args.push('--bail');
    if (opts.visual) args.push('--visual');
    if (opts.locale) args.push('--locale', opts.locale);
    if (opts.iterations && opts.iterations > 1) args.push('--iterations', String(opts.iterations));

    if (opts.manualData && Object.keys(opts.manualData).length > 0) {
      // Write manual data to temp JSON file for --data flag
      tempFile = join(tmpdir(), `sessionsnap-ui-${randomUUID()}.json`);
      await writeFile(tempFile, JSON.stringify([opts.manualData]), 'utf-8');
      args.push('--data', tempFile);
    } else if (opts.mock) {
      args.push('--mock');
    }

    // SSE response
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const sse = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    sse('start', { command: `sessionsnap ${args.join(' ')}` });

    const startedAt = new Date().toISOString();

    const child = spawn(process.execPath, [CLI_PATH, ...args], {
      cwd: process.cwd(),
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stdout.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        sse('log', { text: line });
      }
    });

    child.stderr.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        sse('log', { text: line, error: true });
      }
    });

    child.on('close', async (code) => {
      const completedAt = new Date().toISOString();
      const durationMs = new Date(completedAt).getTime() - new Date(startedAt).getTime();
      sse('done', { code, durationMs });
      res.end();

      // Save run history
      try {
        await saveRun(name, {
          id: randomUUID(),
          recording: rec,
          startedAt,
          completedAt,
          durationMs,
          exitCode: code,
          status: code === 0 ? 'success' : 'failed',
          options: {
            speed: opts.speed || 1,
            headless: !!opts.headless,
            mock: !!opts.mock,
            iterations: opts.iterations || 1,
            locale: opts.locale || 'en',
          },
        });
      } catch { /* ignore run save errors */ }

      if (tempFile) {
        try { await unlink(tempFile); } catch { /* ignore */ }
      }
    });

    // Kill child on client disconnect
    req.on('close', () => {
      try { child.kill(); } catch { /* ignore */ }
    });
  } catch (err) {
    if (tempFile) {
      try { await unlink(tempFile); } catch { /* ignore */ }
    }
    if (!res.headersSent) json(res, { error: err.message }, 400);
  }
}

/** GET /api/stats */
async function apiStats(req, res) {
  try {
    const stats = await getStats();
    json(res, stats);
  } catch (err) {
    json(res, { error: err.message }, 500);
  }
}

/** POST /api/profiles/:name/recordings/:rec/mock-preview */
async function apiMockPreview(req, res, { name, rec }) {
  try {
    const opts = JSON.parse(await collectBody(req));
    const locale = opts.locale || 'en';

    let schema = await loadSchema(name, rec);
    if (!schema) {
      let actions;
      try {
        actions = await loadRecordingByName(name, rec);
      } catch {
        actions = await loadActions(name, rec);
      }
      schema = extractSchema(actions, rec, { locale });
      await saveSchema(name, rec, schema);
    }

    const { generateMockValues } = await import('../core/faker-fill.js');
    const mockValues = await generateMockValues(schema, { locale });
    json(res, { schema, mockValues });
  } catch (err) {
    json(res, { error: err.message }, 500);
  }
}

// ─── Server ─────────────────────────────────────────────

export function startServer(opts = {}) {
  return new Promise(async (resolve, reject) => {
    try {
      const port = opts.port || (await findFreePort());
      const indexHtml = await readFile(join(__dirname, 'index.html'), 'utf-8');

      const server = createServer(async (req, res) => {
        const { pathname } = new URL(req.url, `http://localhost:${port}`);
        const method = req.method;

        try {
          // ── API Routes ──
          if (pathname === '/api/stats' && method === 'GET') return apiStats(req, res);
          if (pathname === '/api/profiles' && method === 'GET') return apiListProfiles(req, res);

          let p;
          if ((p = matchPath(pathname, '/api/profiles/:name')) && method === 'GET') return apiGetProfile(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/recordings')) && method === 'GET') return apiListRecordings(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/recordings/:rec/actions')) && method === 'GET') return apiGetActions(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/recordings/:rec/schema')) && method === 'GET') return apiGetSchema(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/recordings/:rec/schema')) && method === 'PUT') return apiUpdateSchema(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/annotations')) && method === 'GET') return apiGetAnnotations(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/screenshots')) && method === 'GET') return apiListScreenshots(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/runs')) && method === 'GET') return apiGetRuns(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/recordings/:rec/replay')) && method === 'POST') return apiReplay(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/recordings/:rec/mock-preview')) && method === 'POST') return apiMockPreview(req, res, p);

          // ── DELETE Routes ──
          if ((p = matchPath(pathname, '/api/profiles/:name')) && method === 'DELETE') return apiDeleteProfile(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/recordings/:rec')) && method === 'DELETE') return apiDeleteRecording(req, res, p);
          if ((p = matchPath(pathname, '/api/profiles/:name/screenshots/:file')) && method === 'DELETE') return apiDeleteScreenshot(req, res, p);

          // ── File serving (screenshots etc.) ──
          if ((p = matchPath(pathname, '/files/:name/:file')) && method === 'GET') return apiServeFile(req, res, p);

          // ── SPA fallback: serve index.html for all other routes ──
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(indexHtml);
        } catch (err) {
          console.error('[sessionsnap-ui] Error:', err.message);
          if (!res.headersSent) json(res, { error: err.message }, 500);
        }
      });

      server.listen(port, () => {
        const url = `http://localhost:${port}`;
        console.log(`\n  \x1b[1m\x1b[35m⚡ SessionSnap UI\x1b[0m`);
        console.log(`  \x1b[2mLocal:\x1b[0m   ${url}\n`);
        if (!opts.noBrowser) openBrowser(url);
        resolve({ server, port, url });
      });

      server.on('error', reject);
    } catch (err) {
      reject(err);
    }
  });
}
