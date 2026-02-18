import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile, readdir, access, rm } from 'node:fs/promises';
import { ensureDb, getKnex } from './db.js';

const BASE_DIR = join(homedir(), '.sessionsnap', 'profiles');

export const DEFAULT_VIEWPORT = { width: 1440, height: 900 };

// ─── Profile directories (kept for Chrome userDataDir + screenshots) ─────

export function getProfileDir(profile) {
  return join(BASE_DIR, profile);
}

export async function ensureProfileDir(profile) {
  const dir = getProfileDir(profile);
  await mkdir(dir, { recursive: true });
  // Ensure profile row exists in DB
  const knex = await ensureDb();
  await knex('profiles')
    .insert({ name: profile, created_at: new Date().toISOString() })
    .onConflict('name')
    .ignore();
  return dir;
}

// ─── Snapshot ────────────────────────────────────────────

export function getSnapshotPath(profile) {
  // Kept for backward compatibility — returns virtual path
  return join(getProfileDir(profile), 'snapshot.json');
}

export async function saveSnapshot(profile, data) {
  await ensureProfileDir(profile);
  const knex = await ensureDb();
  const jsonStr = JSON.stringify(data);
  const now = data.meta?.updatedAt || data.meta?.capturedAt || new Date().toISOString();

  // Upsert into snapshots
  const existing = await knex('snapshots').where({ profile }).first();
  if (existing) {
    await knex('snapshots').where({ profile }).update({ data: jsonStr, updated_at: now });
  } else {
    await knex('snapshots').insert({ profile, data: jsonStr, updated_at: now });
  }

  return getSnapshotPath(profile);
}

export async function loadSnapshot(profile) {
  const knex = await ensureDb();

  // Try SQLite first
  const row = await knex('snapshots').where({ profile }).first();
  if (row) {
    return JSON.parse(row.data);
  }

  // Fall back to file (un-migrated profiles)
  const filePath = getSnapshotPath(profile);
  try {
    await access(filePath);
  } catch {
    throw new Error(`Snapshot not found for profile "${profile}". Run "sessionsnap capture" first.`);
  }
  const raw = await readFile(filePath, 'utf-8');
  return JSON.parse(raw);
}

// ─── Screenshots (remain as files) ──────────────────────

export function getScreenshotPath(profile, label = 'capture') {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  return join(getProfileDir(profile), `${label}-${ts}.png`);
}

export async function saveScreenshot(page, profile, label = 'capture') {
  await ensureProfileDir(profile);
  const filePath = getScreenshotPath(profile, label);
  await page.screenshot({ path: filePath, fullPage: false });
  console.log(`[sessionsnap] Screenshot saved: ${filePath}`);
  return filePath;
}

// ─── Actions / Recordings ────────────────────────────────

export function getActionsPath(profile, label = 'capture') {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  return join(getProfileDir(profile), `actions-${label}-${ts}.json`);
}

export function getNamedActionsPath(profile, name) {
  const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(getProfileDir(profile), `actions-${safeName}.json`);
}

export async function saveActions(profile, actions, label = 'capture') {
  await ensureProfileDir(profile);
  const knex = await ensureDb();
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const fileLabel = `actions-${label}-${ts}.json`;

  await knex('recordings').insert({
    profile,
    file_label: fileLabel,
    actions: JSON.stringify(actions),
    action_count: Array.isArray(actions) ? actions.length : 0,
    created_at: new Date().toISOString(),
  });

  const filePath = join(getProfileDir(profile), fileLabel);
  console.log(`[sessionsnap] Actions saved (${actions.length} events): ${filePath}`);
  return filePath;
}

/**
 * Save actions with a specific file label (used by bundle import).
 */
export async function saveActionsWithLabel(profile, fileLabel, actions) {
  await ensureProfileDir(profile);
  const knex = await ensureDb();
  await knex('recordings').insert({
    profile,
    file_label: fileLabel,
    actions: JSON.stringify(actions),
    action_count: Array.isArray(actions) ? actions.length : 0,
    created_at: new Date().toISOString(),
  });
}

export async function loadActions(profile, file) {
  const knex = await ensureDb();
  const profileDir = getProfileDir(profile);

  if (file) {
    // Try DB by file_label
    let row = await knex('recordings').where({ profile, file_label: file }).first();
    if (row) return JSON.parse(row.actions);

    // Try DB by name
    const derivedName = file.replace(/^actions-/, '').replace(/\.json$/, '');
    row = await knex('recordings').where({ profile, name: derivedName }).first();
    if (row) return JSON.parse(row.actions);

    // Fall back to file
    const filePath = join(profileDir, file);
    try {
      await access(filePath);
    } catch {
      throw new Error(`Actions file not found: ${filePath}`);
    }
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  }

  // Auto-detect: newest non-empty recording from DB
  const row = await knex('recordings')
    .where({ profile })
    .whereNot({ action_count: 0 })
    .orderBy('created_at', 'desc')
    .first();
  if (row) {
    const label = row.name || row.file_label;
    console.log(`[sessionsnap] Loading recording: ${label} (${row.action_count} actions)`);
    return JSON.parse(row.actions);
  }

  // Fall back to disk files
  let files;
  try {
    files = await readdir(profileDir);
  } catch {
    throw new Error(`Profile directory not found for "${profile}".`);
  }
  const actionFiles = files.filter((f) => f.startsWith('actions-') && f.endsWith('.json') && !f.endsWith('.migrated')).sort();
  if (actionFiles.length === 0) {
    throw new Error(`No recorded actions found for profile "${profile}". Use --record first.`);
  }

  for (let i = actionFiles.length - 1; i >= 0; i--) {
    const raw = await readFile(join(profileDir, actionFiles[i]), 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      console.log(`[sessionsnap] Loading recording: ${actionFiles[i]} (${parsed.length} actions)`);
      return parsed;
    }
  }
  throw new Error(`No recorded actions found for profile "${profile}". All recordings are empty.`);
}

export async function listActionFiles(profile) {
  const knex = await ensureDb();

  // Get from DB
  const rows = await knex('recordings')
    .where({ profile })
    .orderBy('created_at', 'asc');
  if (rows.length > 0) {
    return rows.map((r) => r.file_label || `actions-${r.name}.json`).filter(Boolean);
  }

  // Fall back to filesystem
  const profileDir = getProfileDir(profile);
  try {
    const files = await readdir(profileDir);
    return files.filter((f) => f.startsWith('actions-') && f.endsWith('.json') && !f.endsWith('.migrated')).sort();
  } catch {
    return [];
  }
}

// ─── Profiles ────────────────────────────────────────────

export async function listProfiles() {
  const knex = await ensureDb();

  // Get DB profiles
  const dbProfiles = await knex('profiles').select('name').orderBy('name');
  const names = new Set(dbProfiles.map((r) => r.name));

  // Also check filesystem for un-migrated profiles
  try {
    const entries = await readdir(BASE_DIR, { withFileTypes: true });
    for (const e of entries) {
      if (e.isDirectory()) names.add(e.name);
    }
  } catch { /* ignore */ }

  return [...names].sort();
}

export async function deleteProfile(profile) {
  const knex = await ensureDb();

  // Delete from DB (cascade deletes snapshots, recordings, annotations, schemas, runs)
  await knex('profiles').where({ name: profile }).del();

  // Delete filesystem directory
  const profileDir = getProfileDir(profile);
  try {
    await access(profileDir);
    await rm(profileDir, { recursive: true, force: true });
  } catch { /* ignore if not on disk */ }

  return profileDir;
}

// ─── Named recordings metadata ───────────────────────────

export function getRecordingsMetadataPath(profile) {
  return join(getProfileDir(profile), 'recordings.json');
}

export async function loadRecordingsMetadata(profile) {
  const knex = await ensureDb();
  const rows = await knex('recordings').where({ profile }).whereNotNull('name');

  if (rows.length > 0) {
    const result = {};
    for (const row of rows) {
      result[row.name] = {
        file: row.file_label || `actions-${row.name}.json`,
        createdAt: row.created_at,
        actionCount: row.action_count,
      };
    }
    return result;
  }

  // Fall back to file
  const metaPath = getRecordingsMetadataPath(profile);
  try {
    await access(metaPath);
    const raw = await readFile(metaPath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export async function saveRecordingMetadata(profile, name, filename, metadata = {}) {
  await ensureProfileDir(profile);
  const knex = await ensureDb();

  // Try to find existing recording by name or file_label
  let existing = await knex('recordings').where({ profile, name }).first();
  if (!existing && filename) {
    existing = await knex('recordings').where({ profile, file_label: filename }).first();
  }

  if (existing) {
    // Update existing row with name and metadata
    await knex('recordings').where({ id: existing.id }).update({
      name,
      file_label: filename || existing.file_label,
      action_count: metadata.actionCount ?? existing.action_count,
      created_at: metadata.createdAt || existing.created_at,
    });
  } else {
    // Insert new row (actions may not be saved yet)
    await knex('recordings').insert({
      profile,
      name,
      file_label: filename || null,
      actions: '[]',
      action_count: metadata.actionCount || 0,
      created_at: metadata.createdAt || new Date().toISOString(),
    });
  }
}

export async function loadRecordingByName(profile, name) {
  const knex = await ensureDb();

  const row = await knex('recordings').where({ profile, name }).first();
  if (row) {
    const actions = JSON.parse(row.actions);
    console.log(`[sessionsnap] Loading recording "${name}": (${actions.length} actions)`);
    return actions;
  }

  // Fall back to legacy metadata + file
  const meta = await loadRecordingsMetadata(profile);
  const entry = meta[name];
  if (!entry) {
    throw new Error(`Recording "${name}" not found for profile "${profile}". Available: ${Object.keys(meta).join(', ') || '(none)'}`);
  }
  const filePath = join(getProfileDir(profile), entry.file);
  try {
    await access(filePath);
  } catch {
    throw new Error(`Recording file not found: ${filePath}`);
  }
  const raw = await readFile(filePath, 'utf-8');
  const actions = JSON.parse(raw);
  console.log(`[sessionsnap] Loading recording "${name}": ${entry.file} (${actions.length} actions)`);
  return actions;
}

export async function listNamedRecordings(profile) {
  const knex = await ensureDb();
  const rows = await knex('recordings')
    .where({ profile })
    .whereNotNull('name')
    .orderBy('created_at', 'asc');

  if (rows.length > 0) {
    return rows.map((r) => ({
      name: r.name,
      file: r.file_label || `actions-${r.name}.json`,
      createdAt: r.created_at,
      actionCount: r.action_count,
    }));
  }

  // Fall back to legacy
  const meta = await loadRecordingsMetadata(profile);
  const result = [];
  for (const [recName, entry] of Object.entries(meta)) {
    result.push({ name: recName, ...entry });
  }
  return result.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

// ─── Delete recording ────────────────────────────────────

export async function deleteRecording(profile, name) {
  const knex = await ensureDb();

  // Try by name
  let deleted = await knex('recordings').where({ profile, name }).del();
  if (deleted > 0) {
    // Also delete associated schema
    await knex('schemas').where({ profile, recording_name: name }).del();
    return;
  }

  // Try by file_label
  deleted = await knex('recordings').where({ profile, file_label: name }).del();
  if (deleted > 0) return;

  // Fall back to filesystem (bare file)
  const dir = getProfileDir(profile);
  const actionsFile = join(dir, name);
  try {
    await access(actionsFile);
    await rm(actionsFile, { force: true });
  } catch {
    throw new Error(`Recording "${name}" not found for profile "${profile}".`);
  }
}

// ─── Runs history ────────────────────────────────────────

export function getRunsPath(profile) {
  return join(getProfileDir(profile), 'runs.json');
}

export async function loadRuns(profile) {
  const knex = await ensureDb();
  const rows = await knex('runs')
    .where({ profile })
    .orderBy('started_at', 'asc');

  if (rows.length > 0) {
    return rows.map((r) => ({
      id: r.id,
      recording: r.recording,
      startedAt: r.started_at,
      completedAt: r.completed_at,
      durationMs: r.duration_ms,
      exitCode: r.exit_code,
      status: r.status,
      options: r.options ? JSON.parse(r.options) : null,
    }));
  }

  // Fall back to file
  const filePath = getRunsPath(profile);
  try {
    await access(filePath);
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function saveRun(profile, run) {
  await ensureProfileDir(profile);
  const knex = await ensureDb();
  await knex('runs').insert({
    id: run.id,
    profile,
    recording: run.recording || '',
    started_at: run.startedAt || null,
    completed_at: run.completedAt || null,
    duration_ms: run.durationMs || null,
    exit_code: run.exitCode ?? null,
    status: run.status || null,
    options: run.options ? JSON.stringify(run.options) : null,
  });
}

// ─── Annotations ─────────────────────────────────────────

export function getAnnotationsPath(profile) {
  return join(getProfileDir(profile), 'annotations.json');
}

export async function loadAnnotations(profile) {
  const knex = await ensureDb();
  const rows = await knex('annotations')
    .where({ profile })
    .orderBy('created_at', 'asc');

  if (rows.length > 0) {
    return rows.map((r) => JSON.parse(r.data));
  }

  // Fall back to file
  const filePath = getAnnotationsPath(profile);
  try {
    await access(filePath);
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function saveAnnotation(profile, annotation) {
  await ensureProfileDir(profile);
  const knex = await ensureDb();

  const existing = await knex('annotations').where({ id: annotation.id }).first();
  if (existing) {
    await knex('annotations')
      .where({ id: annotation.id })
      .update({ data: JSON.stringify(annotation) });
  } else {
    await knex('annotations').insert({
      id: annotation.id,
      profile,
      data: JSON.stringify(annotation),
      created_at: annotation.timestamp || new Date().toISOString(),
    });
  }
  return getAnnotationsPath(profile);
}

export async function deleteAnnotation(profile, id) {
  const knex = await ensureDb();
  await knex('annotations').where({ id, profile }).del();
  return getAnnotationsPath(profile);
}

// ─── Schema ──────────────────────────────────────────────

export function getSchemaPath(profile, recordingName) {
  const safeName = recordingName.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(getProfileDir(profile), `schema-${safeName}.json`);
}

export async function saveSchema(profile, recordingName, schema) {
  await ensureProfileDir(profile);
  const knex = await ensureDb();
  const jsonStr = JSON.stringify(schema);
  const now = new Date().toISOString();

  const existing = await knex('schemas')
    .where({ profile, recording_name: recordingName })
    .first();
  if (existing) {
    await knex('schemas')
      .where({ profile, recording_name: recordingName })
      .update({ data: jsonStr, updated_at: now });
  } else {
    await knex('schemas').insert({
      profile,
      recording_name: recordingName,
      data: jsonStr,
      updated_at: now,
    });
  }

  const filePath = getSchemaPath(profile, recordingName);
  console.log(`[sessionsnap] Schema saved: ${filePath}`);
  return filePath;
}

export async function loadSchema(profile, recordingName) {
  const knex = await ensureDb();
  const row = await knex('schemas')
    .where({ profile, recording_name: recordingName })
    .first();
  if (row) return JSON.parse(row.data);

  // Fall back to file
  const filePath = getSchemaPath(profile, recordingName);
  try {
    await access(filePath);
  } catch {
    return null;
  }
  const raw = await readFile(filePath, 'utf-8');
  return JSON.parse(raw);
}

// ─── Stats (aggregate queries) ───────────────────────────

export async function getStats() {
  const knex = await ensureDb();

  const [profiles] = await knex('profiles').count('* as c');
  const [recordings] = await knex('recordings').count('* as c');
  const [annotations] = await knex('annotations').count('* as c');
  const [runsTotal] = await knex('runs').count('* as c');
  const [runsSuccess] = await knex('runs').where({ status: 'success' }).count('* as c');
  const [runsFailed] = await knex('runs').where({ status: 'failed' }).count('* as c');
  const [durationAgg] = await knex('runs')
    .sum('duration_ms as total')
    .avg('duration_ms as avg');

  // Screenshots counted from filesystem
  let screenshotCount = 0;
  try {
    const profileNames = await knex('profiles').select('name');
    for (const { name } of profileNames) {
      const dir = getProfileDir(name);
      try {
        const files = await readdir(dir);
        screenshotCount += files.filter((f) => f.endsWith('.png')).length;
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }

  return {
    profiles: profiles.c,
    recordings: recordings.c,
    screenshots: screenshotCount,
    annotations: annotations.c,
    runs: {
      total: runsTotal.c,
      success: runsSuccess.c,
      failed: runsFailed.c,
    },
    totalDurationMs: durationAgg.total || 0,
    avgDurationMs: Math.round(durationAgg.avg || 0),
  };
}
