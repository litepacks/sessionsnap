/**
 * Bundle — collects and restores profile data (snapshot + recordings + actions)
 * for encrypted export/import.
 */

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  getProfileDir,
  ensureProfileDir,
  loadSnapshot,
  loadRecordingsMetadata,
} from '../store.js';

const BUNDLE_VERSION = 1;

/**
 * Export a profile into a JSON bundle object.
 * Collects snapshot.json, recordings.json, and all actions-*.json files.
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

  return {
    version: BUNDLE_VERSION,
    profile,
    exportedAt: new Date().toISOString(),
    snapshot,
    recordings,
    actions,
  };
}

/**
 * Import a bundle object into a profile directory.
 * Writes snapshot.json, recordings.json, and all actions files.
 *
 * @param {string} profile - Profile name to import into
 * @param {object} bundle - Decrypted bundle object
 */
export async function importBundle(profile, bundle) {
  if (!bundle || bundle.version !== BUNDLE_VERSION) {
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
}
