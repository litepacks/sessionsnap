/**
 * Database layer — SQLite via better-sqlite3 (sync) and knex (async query builder).
 *
 * Two access modes:
 *   1. getRawDb()  — synchronous better-sqlite3 Database (used by recorder for crash-safe writes)
 *   2. getKnex()   — async knex instance (used by store.js for all other operations)
 *
 * Both point to the same `~/.sessionsnap/sessionsnap.db` file with WAL journal mode.
 */

import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { mkdirSync, existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { readdir, readFile, rename, access } from 'node:fs/promises';
import Database from 'better-sqlite3';
import Knex from 'knex';

const BASE_DIR = join(homedir(), '.sessionsnap');
const DB_PATH = join(BASE_DIR, 'sessionsnap.db');
const PROFILES_DIR = join(BASE_DIR, 'profiles');

// ─── Raw better-sqlite3 (synchronous) ───────────────────

let _rawDb = null;
let _schemaReady = false;

export function getRawDb() {
  if (!_rawDb) {
    mkdirSync(dirname(DB_PATH), { recursive: true });
    _rawDb = new Database(DB_PATH);
    _rawDb.pragma('journal_mode = WAL');
    _rawDb.pragma('foreign_keys = ON');
  }
  if (!_schemaReady) {
    ensureSchemaSync(_rawDb);
    _schemaReady = true;
  }
  return _rawDb;
}

function ensureSchemaSync(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      name TEXT PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS snapshots (
      profile TEXT PRIMARY KEY REFERENCES profiles(name) ON DELETE CASCADE,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      name TEXT,
      file_label TEXT,
      actions TEXT NOT NULL DEFAULT '[]',
      action_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_rec_profile_name
      ON recordings(profile, name) WHERE name IS NOT NULL;

    CREATE TABLE IF NOT EXISTS annotations (
      id TEXT PRIMARY KEY,
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS schemas (
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      recording_name TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (profile, recording_name)
    );

    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      recording TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      duration_ms INTEGER,
      exit_code INTEGER,
      status TEXT,
      options TEXT
    );
  `);
}

// ─── Knex (async) ────────────────────────────────────────

let _knex = null;
let _knexReady = null; // Promise that resolves once schema + migration are done

export function getKnex() {
  if (!_knex) {
    mkdirSync(dirname(DB_PATH), { recursive: true });
    _knex = Knex({
      client: 'better-sqlite3',
      connection: { filename: DB_PATH },
      useNullAsDefault: true,
      pool: {
        afterCreate(conn, cb) {
          conn.pragma('journal_mode = WAL');
          conn.pragma('foreign_keys = ON');
          cb(null, conn);
        },
      },
    });
  }
  return _knex;
}

/**
 * Ensure database is ready (schema created + JSON files migrated).
 * Call this before any store operation.
 * Safe to call multiple times — runs once.
 */
export async function ensureDb() {
  if (!_knexReady) {
    _knexReady = _initAsync();
  }
  return _knexReady;
}

async function _initAsync() {
  const knex = getKnex();

  // Create tables if not exist (via raw SQL for atomicity)
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS profiles (
      name TEXT PRIMARY KEY,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS snapshots (
      profile TEXT PRIMARY KEY REFERENCES profiles(name) ON DELETE CASCADE,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      name TEXT,
      file_label TEXT,
      actions TEXT NOT NULL DEFAULT '[]',
      action_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await knex.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_rec_profile_name
      ON recordings(profile, name) WHERE name IS NOT NULL
  `);
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS annotations (
      id TEXT PRIMARY KEY,
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS schemas (
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      recording_name TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (profile, recording_name)
    )
  `);
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      profile TEXT NOT NULL REFERENCES profiles(name) ON DELETE CASCADE,
      recording TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      duration_ms INTEGER,
      exit_code INTEGER,
      status TEXT,
      options TEXT
    )
  `);

  // Auto-migrate existing JSON files
  await migrateJsonFiles(knex);

  return knex;
}

// ─── JSON → SQLite Migration ─────────────────────────────

async function migrateJsonFiles(knex) {
  if (!existsSync(PROFILES_DIR)) return;

  let profileDirs;
  try {
    profileDirs = readdirSync(PROFILES_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return;
  }

  for (const profileName of profileDirs) {
    const dir = join(PROFILES_DIR, profileName);
    await migrateProfile(knex, profileName, dir);
  }
}

async function migrateProfile(knex, profileName, dir) {
  // Ensure profile row exists
  await knex('profiles')
    .insert({ name: profileName, created_at: new Date().toISOString() })
    .onConflict('name')
    .ignore();

  // ── Snapshot ──
  await migrateFile(dir, 'snapshot.json', async (data) => {
    const existing = await knex('snapshots').where({ profile: profileName }).first();
    if (!existing) {
      await knex('snapshots').insert({
        profile: profileName,
        data: JSON.stringify(data),
        updated_at: data.meta?.updatedAt || data.meta?.capturedAt || new Date().toISOString(),
      });
    }
  });

  // ── Recordings metadata + actions ──
  const recordingsJsonPath = join(dir, 'recordings.json');
  if (existsSync(recordingsJsonPath)) {
    try {
      const meta = JSON.parse(readFileSync(recordingsJsonPath, 'utf-8'));
      for (const [name, entry] of Object.entries(meta)) {
        const existingRec = await knex('recordings')
          .where({ profile: profileName, name })
          .first();
        if (existingRec) continue;

        // Try to load corresponding actions file
        let actions = '[]';
        let actionCount = entry.actionCount || 0;
        if (entry.file) {
          const actionsPath = join(dir, entry.file);
          if (existsSync(actionsPath)) {
            const actionsData = JSON.parse(readFileSync(actionsPath, 'utf-8'));
            actions = JSON.stringify(actionsData);
            actionCount = actionsData.length;
            // Rename migrated actions file
            safeRename(actionsPath);
          }
        }

        await knex('recordings').insert({
          profile: profileName,
          name,
          file_label: entry.file || null,
          actions,
          action_count: actionCount,
          created_at: entry.createdAt || new Date().toISOString(),
        });
      }
      safeRename(recordingsJsonPath);
    } catch { /* skip corrupt files */ }
  }

  // ── Unnamed action files (not in recordings.json) ──
  try {
    const files = readdirSync(dir);
    const actionFiles = files.filter(
      (f) => f.startsWith('actions-') && f.endsWith('.json') && !f.endsWith('.migrated'),
    );
    for (const file of actionFiles) {
      const filePath = join(dir, file);
      // Check if already migrated (exists in DB by file_label)
      const exists = await knex('recordings')
        .where({ profile: profileName, file_label: file })
        .first();
      if (exists) {
        safeRename(filePath);
        continue;
      }
      // Also check by derived name
      const derivedName = file.replace(/^actions-/, '').replace(/\.json$/, '');
      const existsByName = await knex('recordings')
        .where({ profile: profileName, name: derivedName })
        .first();
      if (existsByName) {
        safeRename(filePath);
        continue;
      }

      try {
        const data = JSON.parse(readFileSync(filePath, 'utf-8'));
        await knex('recordings').insert({
          profile: profileName,
          file_label: file,
          actions: JSON.stringify(data),
          action_count: Array.isArray(data) ? data.length : 0,
          created_at: new Date().toISOString(),
        });
        safeRename(filePath);
      } catch { /* skip corrupt files */ }
    }
  } catch { /* ignore */ }

  // ── Annotations ──
  await migrateFile(dir, 'annotations.json', async (data) => {
    if (!Array.isArray(data)) return;
    for (const ann of data) {
      if (!ann.id) continue;
      const exists = await knex('annotations').where({ id: ann.id }).first();
      if (!exists) {
        await knex('annotations').insert({
          id: ann.id,
          profile: profileName,
          data: JSON.stringify(ann),
          created_at: ann.timestamp || new Date().toISOString(),
        });
      }
    }
  });

  // ── Schemas ──
  try {
    const files = readdirSync(dir);
    const schemaFiles = files.filter(
      (f) => f.startsWith('schema-') && f.endsWith('.json') && !f.endsWith('.migrated'),
    );
    for (const file of schemaFiles) {
      const recName = file.replace(/^schema-/, '').replace(/\.json$/, '');
      const existing = await knex('schemas')
        .where({ profile: profileName, recording_name: recName })
        .first();
      if (existing) {
        safeRename(join(dir, file));
        continue;
      }
      try {
        const data = JSON.parse(readFileSync(join(dir, file), 'utf-8'));
        await knex('schemas').insert({
          profile: profileName,
          recording_name: recName,
          data: JSON.stringify(data),
          updated_at: new Date().toISOString(),
        });
        safeRename(join(dir, file));
      } catch { /* skip */ }
    }
  } catch { /* ignore */ }

  // ── Runs ──
  await migrateFile(dir, 'runs.json', async (data) => {
    if (!Array.isArray(data)) return;
    for (const run of data) {
      if (!run.id) continue;
      const exists = await knex('runs').where({ id: run.id }).first();
      if (!exists) {
        await knex('runs').insert({
          id: run.id,
          profile: profileName,
          recording: run.recording || '',
          started_at: run.startedAt || null,
          completed_at: run.completedAt || null,
          duration_ms: run.durationMs || null,
          exit_code: run.exitCode ?? null,
          status: run.status || null,
          options: run.options ? JSON.stringify(run.options) : null,
        });
      }
    }
  });
}

async function migrateFile(dir, filename, handler) {
  const filePath = join(dir, filename);
  if (!existsSync(filePath)) return;
  try {
    const raw = readFileSync(filePath, 'utf-8');
    const data = JSON.parse(raw);
    await handler(data);
    safeRename(filePath);
  } catch { /* skip corrupt files */ }
}

function safeRename(filePath) {
  try {
    if (existsSync(filePath) && !filePath.endsWith('.migrated')) {
      renameSync(filePath, filePath + '.migrated');
    }
  } catch { /* ignore */ }
}

// ─── Teardown (for tests) ────────────────────────────────

export async function closeDb() {
  if (_knex) {
    await _knex.destroy();
    _knex = null;
    _knexReady = null;
  }
  if (_rawDb) {
    _rawDb.close();
    _rawDb = null;
    _schemaReady = false;
  }
}
