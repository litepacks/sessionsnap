import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, writeFile, readFile, readdir, access, rm } from 'node:fs/promises';

const BASE_DIR = join(homedir(), '.sessionsnap', 'profiles');

export const DEFAULT_VIEWPORT = { width: 1440, height: 900 };

export function getProfileDir(profile) {
  return join(BASE_DIR, profile);
}

export async function ensureProfileDir(profile) {
  const dir = getProfileDir(profile);
  await mkdir(dir, { recursive: true });
  return dir;
}

export function getSnapshotPath(profile) {
  return join(getProfileDir(profile), 'snapshot.json');
}

export async function saveSnapshot(profile, data) {
  await ensureProfileDir(profile);
  const filePath = getSnapshotPath(profile);
  await writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
  return filePath;
}

export async function loadSnapshot(profile) {
  const filePath = getSnapshotPath(profile);
  try {
    await access(filePath);
  } catch {
    throw new Error(`Snapshot not found for profile "${profile}". Run "sessionsnap capture" first.`);
  }
  const raw = await readFile(filePath, 'utf-8');
  return JSON.parse(raw);
}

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

export function getActionsPath(profile, label = 'capture') {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  return join(getProfileDir(profile), `actions-${label}-${ts}.json`);
}

export async function saveActions(profile, actions, label = 'capture') {
  await ensureProfileDir(profile);
  const filePath = getActionsPath(profile, label);
  await writeFile(filePath, JSON.stringify(actions, null, 2), 'utf-8');
  console.log(`[sessionsnap] Actions saved (${actions.length} events): ${filePath}`);
  return filePath;
}

export async function loadActions(profile, file) {
  const profileDir = getProfileDir(profile);

  if (file) {
    // Load a specific actions file
    const filePath = join(profileDir, file);
    try {
      await access(filePath);
    } catch {
      throw new Error(`Actions file not found: ${filePath}`);
    }
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  }

  // Auto-detect: load the most recent non-empty actions file
  let files;
  try {
    files = await readdir(profileDir);
  } catch {
    throw new Error(`Profile directory not found for "${profile}".`);
  }
  const actionFiles = files.filter((f) => f.startsWith('actions-') && f.endsWith('.json')).sort();
  if (actionFiles.length === 0) {
    throw new Error(`No recorded actions found for profile "${profile}". Use --record first.`);
  }

  // Try from newest to oldest, skip empty recordings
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
  const profileDir = getProfileDir(profile);
  try {
    const files = await readdir(profileDir);
    return files.filter((f) => f.startsWith('actions-') && f.endsWith('.json')).sort();
  } catch {
    return [];
  }
}

export async function listProfiles() {
  try {
    const entries = await readdir(BASE_DIR, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

export async function deleteProfile(profile) {
  const profileDir = getProfileDir(profile);
  try {
    await access(profileDir);
  } catch {
    throw new Error(`Profile "${profile}" not found.`);
  }
  await rm(profileDir, { recursive: true, force: true });
  return profileDir;
}

// --- Named recordings metadata ---

export function getRecordingsMetadataPath(profile) {
  return join(getProfileDir(profile), 'recordings.json');
}

export async function loadRecordingsMetadata(profile) {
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
  const metaPath = getRecordingsMetadataPath(profile);
  const existing = await loadRecordingsMetadata(profile);
  existing[name] = {
    file: filename,
    createdAt: metadata.createdAt || new Date().toISOString(),
    actionCount: metadata.actionCount || 0,
  };
  await writeFile(metaPath, JSON.stringify(existing, null, 2), 'utf-8');
}

export function getNamedActionsPath(profile, name) {
  // Sanitize name for filesystem: replace invalid chars with underscores
  const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(getProfileDir(profile), `actions-${safeName}.json`);
}

export async function loadRecordingByName(profile, name) {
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
  const meta = await loadRecordingsMetadata(profile);
  const result = [];
  for (const [name, entry] of Object.entries(meta)) {
    result.push({ name, ...entry });
  }
  return result.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
}

// --- Annotations ---

export function getAnnotationsPath(profile) {
  return join(getProfileDir(profile), 'annotations.json');
}

export async function loadAnnotations(profile) {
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
  const filePath = getAnnotationsPath(profile);
  const existing = await loadAnnotations(profile);
  // Update if same id exists, otherwise append
  const idx = existing.findIndex((a) => a.id === annotation.id);
  if (idx >= 0) {
    existing[idx] = annotation;
  } else {
    existing.push(annotation);
  }
  await writeFile(filePath, JSON.stringify(existing, null, 2), 'utf-8');
  return filePath;
}

export async function deleteAnnotation(profile, id) {
  await ensureProfileDir(profile);
  const filePath = getAnnotationsPath(profile);
  const existing = await loadAnnotations(profile);
  const filtered = existing.filter((a) => a.id !== id);
  await writeFile(filePath, JSON.stringify(filtered, null, 2), 'utf-8');
  return filePath;
}

// --- Schema ---

export function getSchemaPath(profile, recordingName) {
  const safeName = recordingName.replace(/[^a-zA-Z0-9_-]/g, '_');
  return join(getProfileDir(profile), `schema-${safeName}.json`);
}

export async function saveSchema(profile, recordingName, schema) {
  await ensureProfileDir(profile);
  const filePath = getSchemaPath(profile, recordingName);
  await writeFile(filePath, JSON.stringify(schema, null, 2), 'utf-8');
  console.log(`[sessionsnap] Schema saved: ${filePath}`);
  return filePath;
}

export async function loadSchema(profile, recordingName) {
  const filePath = getSchemaPath(profile, recordingName);
  try {
    await access(filePath);
  } catch {
    return null;
  }
  const raw = await readFile(filePath, 'utf-8');
  return JSON.parse(raw);
}
