/**
 * Bundle — collects and restores profile data (snapshot + recordings + actions +
 * Chrome session files) for encrypted export/import.
 *
 * Chrome session files are stored as base64-encoded strings inside the bundle.
 * This allows CI pipelines to restore a fully working browser profile without
 * needing to re-inject cookies or localStorage manually — Chrome loads them
 * natively from userDataDir on launch.
 */

import { readFile, readdir, writeFile, mkdir, access } from 'node:fs/promises';
import { join, dirname, sep } from 'node:path';
import {
  getProfileDir,
  ensureProfileDir,
  loadSnapshot,
  loadRecordingsMetadata,
} from '../store.js';

const BUNDLE_VERSION = 2;

/**
 * Chrome session files to include in the bundle.
 * These contain cookies, localStorage, preferences, and encryption keys —
 * everything Chrome needs to restore an authenticated session.
 *
 * Total size is typically 20-100 KB compressed.
 */
const SESSION_FILES = [
  'Local State',
  'Default/Cookies',
  'Default/Cookies-journal',
  'Default/Local Storage',
  'Default/Network Persistent State',
  'Default/Preferences',
  'Default/Secure Preferences',
];

/**
 * Recursively collect all files under a directory, returning relative paths.
 */
async function collectDirFiles(baseDir, relDir = '') {
  const results = [];
  const fullDir = relDir ? join(baseDir, relDir) : baseDir;

  let entries;
  try {
    entries = await readdir(fullDir, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    const relPath = relDir ? `${relDir}${sep}${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      const children = await collectDirFiles(baseDir, relPath);
      results.push(...children);
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }
  return results;
}

/**
 * Read a Chrome session file (or directory) and return base64-encoded entries.
 * Directories (like Local Storage) are recursively collected.
 *
 * @param {string} profileDir - Absolute path to the profile directory
 * @param {string} relPath - Relative path within the profile
 * @returns {Array<{path: string, data: string}>} Array of { path, data (base64) }
 */
async function readSessionEntry(profileDir, relPath) {
  const fullPath = join(profileDir, relPath);
  const results = [];

  // Check if it exists
  try {
    await access(fullPath);
  } catch {
    return results; // File/dir doesn't exist, skip silently
  }

  // Check if it's a directory
  const entries = await readdir(fullPath, { withFileTypes: true }).catch(() => null);

  if (entries) {
    // It's a directory — recursively collect all files
    const files = await collectDirFiles(fullPath);
    for (const file of files) {
      const fileFull = join(fullPath, file);
      try {
        const buf = await readFile(fileFull);
        // Normalize path separators to forward slashes for cross-platform bundles
        const normalizedPath = `${relPath}/${file}`.replace(/\\/g, '/');
        results.push({ path: normalizedPath, data: buf.toString('base64') });
      } catch {
        // Skip unreadable files
      }
    }
  } else {
    // It's a single file
    try {
      const buf = await readFile(fullPath);
      results.push({ path: relPath.replace(/\\/g, '/'), data: buf.toString('base64') });
    } catch {
      // Skip unreadable
    }
  }

  return results;
}

/**
 * Export a profile into a JSON bundle object.
 * Collects snapshot.json, recordings.json, all actions-*.json files,
 * and Chrome session files (Cookies, Local Storage, Preferences, etc.).
 *
 * @param {string} profile - Profile name
 * @returns {object} Bundle object ready for encryption
 */
export async function exportBundle(profile) {
  const profileDir = getProfileDir(profile);

  // Load snapshot
  const snapshot = await loadSnapshot(profile);

  // Load recordings metadata
  const recordings = await loadRecordingsMetadata(profile);

  // Load all action files
  let files;
  try {
    files = await readdir(profileDir);
  } catch {
    throw new Error(`Profile directory not found for "${profile}".`);
  }

  const actionFiles = files.filter((f) => f.startsWith('actions-') && f.endsWith('.json'));
  const actions = {};

  for (const file of actionFiles) {
    const raw = await readFile(join(profileDir, file), 'utf-8');
    actions[file] = JSON.parse(raw);
  }

  // Collect Chrome session files (binary, base64-encoded)
  const sessionFiles = [];
  let sessionFilesSize = 0;

  for (const relPath of SESSION_FILES) {
    const entries = await readSessionEntry(profileDir, relPath);
    for (const entry of entries) {
      sessionFiles.push(entry);
      sessionFilesSize += Buffer.from(entry.data, 'base64').length;
    }
  }

  console.log(`[sessionsnap] Bundled ${sessionFiles.length} Chrome session files (${(sessionFilesSize / 1024).toFixed(1)} KB)`);

  return {
    version: BUNDLE_VERSION,
    profile,
    exportedAt: new Date().toISOString(),
    snapshot,
    recordings,
    actions,
    sessionFiles,
  };
}

/**
 * Import a bundle object into a profile directory.
 * Writes snapshot.json, recordings.json, all actions files,
 * and restores Chrome session files to the correct paths.
 *
 * @param {string} profile - Profile name to import into
 * @param {object} bundle - Decrypted bundle object
 */
export async function importBundle(profile, bundle) {
  if (!bundle || (bundle.version !== BUNDLE_VERSION && bundle.version !== 1)) {
    throw new Error(`Unsupported bundle version: ${bundle?.version}. Expected ${BUNDLE_VERSION}.`);
  }

  const profileDir = await ensureProfileDir(profile);

  // Write snapshot
  if (bundle.snapshot) {
    // Update profile name in meta to match target profile
    const snapshot = {
      ...bundle.snapshot,
      meta: { ...bundle.snapshot.meta, profile },
    };
    await writeFile(join(profileDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf-8');
  }

  // Write recordings metadata
  if (bundle.recordings && Object.keys(bundle.recordings).length > 0) {
    await writeFile(join(profileDir, 'recordings.json'), JSON.stringify(bundle.recordings, null, 2), 'utf-8');
  }

  // Write action files
  if (bundle.actions) {
    for (const [filename, data] of Object.entries(bundle.actions)) {
      await writeFile(join(profileDir, filename), JSON.stringify(data, null, 2), 'utf-8');
    }
  }

  // Restore Chrome session files (v2 bundles)
  if (bundle.sessionFiles && Array.isArray(bundle.sessionFiles)) {
    let restoredCount = 0;

    for (const entry of bundle.sessionFiles) {
      const targetPath = join(profileDir, entry.path);

      // Ensure parent directory exists
      await mkdir(dirname(targetPath), { recursive: true });

      // Write binary data from base64
      const buf = Buffer.from(entry.data, 'base64');
      await writeFile(targetPath, buf);
      restoredCount++;
    }

    console.log(`[sessionsnap] Restored ${restoredCount} Chrome session files to profile "${profile}"`);
  }
}
