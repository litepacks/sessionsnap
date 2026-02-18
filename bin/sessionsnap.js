#!/usr/bin/env node

import { Command } from 'commander';
import { readdir, readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { getProfileDir, loadSnapshot, loadActions, listProfiles, listActionFiles, deleteProfile, loadRecordingByName, listNamedRecordings, loadAnnotations, saveSchema, loadSchema } from '../src/store.js';
import { encrypt, decrypt } from '../src/core/cipher.js';
import { exportBundle, importBundle } from '../src/core/bundle.js';
import { extractSchema } from '../src/core/schema.js';
import { closeDb } from '../src/db.js';

const program = new Command();

program
  .name('sessionsnap')
  .description('Capture and reuse authenticated browser sessions')
  .version('1.0.0');

program
  .command('capture <url>')
  .description('Launch a browser, login manually, and capture the session')
  .option('--runner <runner>', 'Browser runner: puppeteer or playwright', 'puppeteer')
  .requiredOption('--profile <name>', 'Profile name to save the session under')
  .option('--out <file>', 'Custom output path for the snapshot JSON')
  .option('--wait <minutes>', 'Max minutes to wait for login', parseFloat)
  .option('--target <pattern>', 'Regex pattern to wait for in URL (e.g., "/dashboard" or "^https://.*/app")')
  .option('--fullscreen', 'Launch browser in fullscreen mode')
  .action(async (url, opts) => {
    validateRunner(opts.runner);
    try {
      if (opts.runner === 'puppeteer') {
        const { capture } = await import('../src/puppeteer/capture.js');
        await capture(url, { profile: opts.profile, out: opts.out, waitMinutes: opts.wait, targetPattern: opts.target, fullscreen: opts.fullscreen || false });
      } else {
        const { capture } = await import('../src/playwright/capture.js');
        await capture(url, { profile: opts.profile, out: opts.out, waitMinutes: opts.wait, targetPattern: opts.target, fullscreen: opts.fullscreen || false });
      }
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('open [url]')
  .description('Open a URL using a previously captured session profile (URL defaults to snapshot startUrl)')
  .option('--runner <runner>', 'Browser runner: puppeteer or playwright (auto-detected from profile)')
  .requiredOption('--profile <name>', 'Profile name to load')
  .option('--fullscreen', 'Launch browser in fullscreen mode (auto-detected from capture if not set)')
  .action(async (url, opts) => {
    try {
      const resolvedUrl = await resolveUrl(url, opts.profile);
      const fullscreen = await resolveFullscreen(opts.fullscreen, opts.profile);
      const runner = await resolveRunner(opts.profile, opts.runner);
      if (runner === 'puppeteer') {
        const { open } = await import('../src/puppeteer/open.js');
        await open(resolvedUrl, { profile: opts.profile, fullscreen });
      } else {
        const { open } = await import('../src/playwright/open.js');
        await open(resolvedUrl, { profile: opts.profile, fullscreen });
      }
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('record [url]')
  .description('Record user actions on an existing session profile (URL defaults to snapshot startUrl)')
  .option('--runner <runner>', 'Browser runner: puppeteer or playwright (auto-detected from profile)')
  .requiredOption('--profile <name>', 'Profile name to load')
  .option('--name <recordingName>', 'Pre-set recording name (auto-starts recording)')
  .option('--fullscreen', 'Launch browser in fullscreen mode (auto-detected from capture if not set)')
  .action(async (url, opts) => {
    try {
      const resolvedUrl = await resolveUrl(url, opts.profile);
      const fullscreen = await resolveFullscreen(opts.fullscreen, opts.profile);
      const runner = await resolveRunner(opts.profile, opts.runner);
      if (runner === 'puppeteer') {
        const { record } = await import('../src/puppeteer/record.js');
        await record(resolvedUrl, { profile: opts.profile, recordName: opts.name, fullscreen });
      } else {
        const { record } = await import('../src/playwright/record.js');
        await record(resolvedUrl, { profile: opts.profile, recordName: opts.name, fullscreen });
      }
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('list')
  .description('List all saved profiles')
  .option('--json', 'Output as JSON')
  .action(async (opts) => {
    const profiles = await listProfiles();
    if (profiles.length === 0) {
      console.log('[sessionsnap] No profiles found.');
      return;
    }

    if (opts.json) {
      const result = [];
      for (const name of profiles) {
        const entry = { name };
        try {
          const snap = await loadSnapshot(name);
          entry.runner = snap.meta.runner;
          entry.capturedAt = snap.meta.capturedAt;
          entry.updatedAt = snap.meta.updatedAt || null;
          entry.startUrl = snap.meta.startUrl;
          entry.finalUrl = snap.meta.finalUrl;
          entry.cookies = snap.cookies.length;
        } catch { entry.snapshot = null; }
        try {
          const dir = getProfileDir(name);
          const files = await readdir(dir);
          entry.screenshots = files.filter((f) => f.endsWith('.png')).length;
        } catch { entry.screenshots = 0; }
        try {
          const actionFiles = await listActionFiles(name);
          entry.recordings = actionFiles.length;
        } catch { entry.recordings = 0; }
        result.push(entry);
      }
      console.log(JSON.stringify(result, null, 2));
      return;
    }

    // ANSI color helpers
    const c = {
      bold:    (s) => `\x1b[1m${s}\x1b[0m`,
      green:   (s) => `\x1b[32m${s}\x1b[0m`,
      cyan:    (s) => `\x1b[36m${s}\x1b[0m`,
      yellow:  (s) => `\x1b[33m${s}\x1b[0m`,
      magenta: (s) => `\x1b[35m${s}\x1b[0m`,
      dim:     (s) => `\x1b[2m${s}\x1b[0m`,
      red:     (s) => `\x1b[31m${s}\x1b[0m`,
    };

    console.log(`\n${c.bold(`[sessionsnap] ${profiles.length} profile(s) found:`)}\n`);
    for (const name of profiles) {
      let line = `  ${c.bold(c.green(name))}`;
      try {
        const snap = await loadSnapshot(name);
        const runner = snap.meta.runner;
        const date = snap.meta.updatedAt || snap.meta.capturedAt;
        const relDate = timeSince(date);
        const url = snap.meta.finalUrl || snap.meta.startUrl;
        line += `  ${c.cyan(`[${runner}]`)}  ${c.dim(url)}  ${c.yellow(`(${relDate})`)}`;
      } catch {
        line += `  ${c.red('(no snapshot)')}`;
      }
      try {
        const dir = getProfileDir(name);
        const dirFiles = await readdir(dir).catch(() => []);
        const screenshots = dirFiles.filter((f) => f.endsWith('.png')).length;
        const recFiles = await listActionFiles(name).catch(() => []);
        const extras = [];
        if (screenshots > 0) extras.push(`📸 ${screenshots}`);
        if (recFiles.length > 0) extras.push(`🔴 ${recFiles.length}`);
        if (extras.length > 0) line += `  ${c.magenta(extras.join('  '))}`;
      } catch { /* no dir */ }
      console.log(line);
    }
    console.log();
  });

function timeSince(dateStr) {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

program
  .command('recordings')
  .description('List recorded action files for a profile')
  .requiredOption('--profile <name>', 'Profile name')
  .option('--json', 'Output as JSON')
  .action(async (opts) => {
    const c = {
      bold:    (s) => `\x1b[1m${s}\x1b[0m`,
      green:   (s) => `\x1b[32m${s}\x1b[0m`,
      cyan:    (s) => `\x1b[36m${s}\x1b[0m`,
      yellow:  (s) => `\x1b[33m${s}\x1b[0m`,
      magenta: (s) => `\x1b[35m${s}\x1b[0m`,
      dim:     (s) => `\x1b[2m${s}\x1b[0m`,
      red:     (s) => `\x1b[31m${s}\x1b[0m`,
      white:   (s) => `\x1b[37m${s}\x1b[0m`,
    };

    // Load named recordings from metadata
    const namedRecordings = await listNamedRecordings(opts.profile);
    const namedFileSet = new Set(namedRecordings.map((r) => r.file));

    // Load all action files (including unnamed)
    const files = await listActionFiles(opts.profile);

    if (files.length === 0 && namedRecordings.length === 0) {
      console.log(`[sessionsnap] No recordings found for profile "${opts.profile}".`);
      return;
    }

    const entries = [];

    for (const file of files) {
      let actions = [];
      try {
        actions = await loadActions(opts.profile, file);
      } catch { /* empty or missing */ }
      const count = Array.isArray(actions) ? actions.length : 0;

      // Check if this file has a name in metadata
      const named = namedRecordings.find((r) => r.file === file);
      const recordingName = named ? named.name : null;

      let dateStr = '';
      let relDate = '';
      if (named && named.createdAt) {
        dateStr = named.createdAt;
        relDate = timeSince(dateStr);
      } else if (count > 0 && actions[0].timestamp) {
        dateStr = new Date(actions[0].timestamp).toISOString();
        relDate = timeSince(dateStr);
      }

      // Summarize action types
      const types = {};
      if (Array.isArray(actions)) {
        for (const a of actions) {
          types[a.type] = (types[a.type] || 0) + 1;
        }
      }

      entries.push({ file, name: recordingName, count, date: dateStr, relDate, types });
    }

    if (opts.json) {
      console.log(JSON.stringify(entries, null, 2));
      return;
    }

    console.log(`\n${c.bold(`[sessionsnap] ${entries.length} recording(s) for profile "${opts.profile}":`)}\n`);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const num = c.dim(`${i + 1}.`);
      const displayName = e.name
        ? `${c.bold(c.green(e.name))} ${c.dim(`(${e.file})`)}`
        : c.bold(c.white(e.file));
      const countStr = e.count > 0 ? c.cyan(`${e.count} actions`) : c.red('empty');
      const dateInfo = e.relDate ? c.yellow(`(${e.relDate})`) : '';
      const replayHint = e.name ? c.dim(`replay: --name "${e.name}"`) : c.dim(`replay: --file "${e.file}"`);

      console.log(`  ${num} ${displayName}`);
      console.log(`     ${countStr}  ${dateInfo}  ${replayHint}`);

      if (e.count > 0) {
        const typeSummary = Object.entries(e.types)
          .map(([t, n]) => `${t}:${n}`)
          .join('  ');
        console.log(`     ${c.dim(typeSummary)}`);
      }
      console.log();
    }
  });

program
  .command('status')
  .description('Show profile details: path, session info, and screenshots')
  .requiredOption('--profile <name>', 'Profile name')
  .action(async (opts) => {
    const dir = getProfileDir(opts.profile);
    console.log(`Profile:      ${opts.profile}`);
    console.log(`Directory:    ${dir}`);

    try {
      const snap = await loadSnapshot(opts.profile);
      console.log(`Runner:       ${snap.meta.runner}`);
      console.log(`Captured at:  ${snap.meta.capturedAt}`);
      if (snap.meta.updatedAt) {
        console.log(`Updated at:   ${snap.meta.updatedAt}`);
      }
      console.log(`Start URL:    ${snap.meta.startUrl}`);
      console.log(`Final URL:    ${snap.meta.finalUrl}`);
      console.log(`Cookies:      ${snap.cookies.length}`);
      console.log(`Origins:      ${snap.origins.length}`);
    } catch {
      console.log(`Snapshot:     (not yet captured)`);
    }

    try {
      const dirFiles = await readdir(dir).catch(() => []);
      const screenshots = dirFiles.filter((f) => f.endsWith('.png')).sort();
      if (screenshots.length > 0) {
        console.log(`Screenshots:`);
        for (const s of screenshots) {
          console.log(`  - ${s}`);
        }
      } else {
        console.log(`Screenshots:  (none)`);
      }
    } catch {
      console.log(`Screenshots:  (directory not found)`);
    }

    try {
      const recordings = await listActionFiles(opts.profile);
      if (recordings.length > 0) {
        console.log(`Recordings:`);
        for (const r of recordings) {
          console.log(`  - ${r}`);
        }
      } else {
        console.log(`Recordings:   (none)`);
      }
    } catch {
      console.log(`Recordings:   (directory not found)`);
    }

    // Annotations
    try {
      const annotations = await loadAnnotations(opts.profile);
      if (annotations.length > 0) {
        console.log(`Annotations:  ${annotations.length}`);
        for (const ann of annotations) {
          const preview = ann.text.length > 60 ? ann.text.slice(0, 60) + '...' : ann.text;
          console.log(`  - [${ann.id}] "${preview}" (${ann.url})`);
        }
      } else {
        console.log(`Annotations:  (none)`);
      }
    } catch {
      console.log(`Annotations:  (none)`);
    }
  });

program
  .command('annotations')
  .description('List all annotations for a profile')
  .requiredOption('--profile <name>', 'Profile name')
  .option('--json', 'Output as JSON')
  .action(async (opts) => {
    const c = {
      bold:    (s) => `\x1b[1m${s}\x1b[0m`,
      green:   (s) => `\x1b[32m${s}\x1b[0m`,
      cyan:    (s) => `\x1b[36m${s}\x1b[0m`,
      yellow:  (s) => `\x1b[33m${s}\x1b[0m`,
      magenta: (s) => `\x1b[35m${s}\x1b[0m`,
      dim:     (s) => `\x1b[2m${s}\x1b[0m`,
      red:     (s) => `\x1b[31m${s}\x1b[0m`,
    };

    const annotations = await loadAnnotations(opts.profile);

    if (annotations.length === 0) {
      console.log(`[sessionsnap] No annotations found for profile "${opts.profile}".`);
      return;
    }

    if (opts.json) {
      console.log(JSON.stringify(annotations, null, 2));
      return;
    }

    console.log(`\n${c.bold(`[sessionsnap] ${annotations.length} annotation(s) for profile "${opts.profile}":`)}\n`);
    for (let i = 0; i < annotations.length; i++) {
      const ann = annotations[i];
      const num = c.dim(`${i + 1}.`);
      const text = ann.text.length > 80 ? ann.text.slice(0, 80) + '...' : ann.text;
      const relDate = ann.timestamp ? timeSince(ann.timestamp) : '';
      const coords = c.dim(`(${ann.x}, ${ann.y})`);
      const selector = ann.selector ? c.dim(ann.selector) : '';
      const screenshot = ann.screenshotFile ? c.green(`📸 ${ann.screenshotFile}`) : '';

      console.log(`  ${num} ${c.bold(c.magenta(`📌 "${text}"`))}  ${c.yellow(`(${relDate})`)}`);
      console.log(`     ${c.cyan(ann.url)}  ${coords}  ${selector}`);
      if (screenshot) console.log(`     ${screenshot}`);
      console.log();
    }
  });

program
  .command('clean')
  .description('Delete a profile and all its data (snapshot, screenshots, recordings)')
  .requiredOption('--profile <name>', 'Profile name to delete')
  .option('--force', 'Skip confirmation prompt')
  .action(async (opts) => {
    try {
      // Verify profile exists
      try {
        await loadSnapshot(opts.profile);
      } catch {
        // Profile might exist but snapshot might be missing, check directory
        try {
          const dir = getProfileDir(opts.profile);
          await access(dir);
        } catch {
          console.error(`[sessionsnap] Profile "${opts.profile}" not found.`);
          process.exit(1);
        }
      }

      // Confirmation prompt (unless --force)
      if (!opts.force) {
        const readline = await import('node:readline/promises');
        const rl = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
        });
        const answer = await rl.question(`[sessionsnap] Delete profile "${opts.profile}" and all its data? (yes/no): `);
        rl.close();
        if (answer.toLowerCase() !== 'yes' && answer.toLowerCase() !== 'y') {
          console.log('[sessionsnap] Cancelled.');
          return;
        }
      }

      const deletedPath = await deleteProfile(opts.profile);
      console.log(`[sessionsnap] Profile "${opts.profile}" deleted: ${deletedPath}`);
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('doctor')
  .description('Check if a saved session is still valid (login not expired)')
  .option('--runner <runner>', 'Browser runner: puppeteer or playwright (auto-detected from profile)')
  .requiredOption('--profile <name>', 'Profile name to check')
  .option('--url <url>', 'Custom URL to check (defaults to profile finalUrl)')
  .option('--json', 'Output as JSON')
  .action(async (opts) => {
    try {
      const runner = await resolveRunner(opts.profile, opts.runner);
      let result;
      if (runner === 'puppeteer') {
        const { doctor } = await import('../src/puppeteer/doctor.js');
        result = await doctor({ profile: opts.profile, url: opts.url });
      } else {
        const { doctor } = await import('../src/playwright/doctor.js');
        result = await doctor({ profile: opts.profile, url: opts.url });
      }

      if (opts.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        // ANSI color helpers
        const c = {
          bold:   (s) => `\x1b[1m${s}\x1b[0m`,
          green:  (s) => `\x1b[32m${s}\x1b[0m`,
          yellow: (s) => `\x1b[33m${s}\x1b[0m`,
          red:    (s) => `\x1b[31m${s}\x1b[0m`,
          dim:    (s) => `\x1b[2m${s}\x1b[0m`,
          cyan:   (s) => `\x1b[36m${s}\x1b[0m`,
        };

        const statusIcon = (s) => {
          if (s === 'pass') return c.green('✓ PASS');
          if (s === 'fail') return c.red('✗ FAIL');
          return c.yellow('⚠ WARN');
        };

        console.log();
        console.log(c.bold(`[sessionsnap] Doctor — Profile: "${opts.profile}"`));
        console.log(c.dim(`  URL: ${result.currentUrl || '(unknown)'}`));
        console.log();

        for (const check of result.checks) {
          console.log(`  ${statusIcon(check.status)}  ${c.bold(check.name)}`);
          console.log(`         ${c.dim(check.detail)}`);
        }

        console.log();
        if (result.healthy) {
          console.log(c.bold(c.green('  ✓ Session is healthy — login appears valid.')));
        } else {
          console.log(c.bold(c.red('  ✗ Session may be expired — re-capture recommended.')));
          console.log(c.dim(`    Run: sessionsnap capture <url> --profile ${opts.profile}`));
        }
        console.log();
      }

      if (!result.healthy) {
        process.exit(1);
      }
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('export')
  .description('Export an encrypted session bundle for CI (snapshot + recordings)')
  .requiredOption('--profile <name>', 'Profile name to export')
  .requiredOption('--key <passphrase>', 'Encryption passphrase (or use SESSIONSNAP_KEY env var)')
  .option('--out <file>', 'Output file path (default: <profile>.enc)')
  .option('--stdout', 'Output base64 to stdout (for piping into CI secrets)')
  .action(async (opts) => {
    try {
      const passphrase = opts.key || process.env.SESSIONSNAP_KEY;
      if (!passphrase) {
        console.error('[sessionsnap] Error: --key or SESSIONSNAP_KEY env var is required.');
        process.exit(1);
      }

      // When --stdout is used, redirect all status logs to stderr
      // so stdout contains ONLY the base64 data (safe for piping)
      const log = opts.stdout ? console.error : console.log;
      const origLog = console.log;
      if (opts.stdout) console.log = console.error;

      log(`[sessionsnap] Exporting profile "${opts.profile}"...`);
      const bundle = await exportBundle(opts.profile);
      const plaintext = JSON.stringify(bundle);
      const encrypted = encrypt(plaintext, passphrase);

      const actionCount = Object.keys(bundle.actions).length;
      const recordingCount = Object.keys(bundle.recordings).length;

      if (opts.stdout) {
        console.log = origLog; // Restore before writing to stdout
        // Output base64 to stdout (clean, no extra text)
        process.stdout.write(encrypted.toString('base64'));
      } else {
        log(`[sessionsnap] Exported: ${resolve(opts.out || `${opts.profile}.enc`)}`);
        log(`[sessionsnap]   Snapshot: ✓  Recordings: ${recordingCount}  Action files: ${actionCount}`);
        log(`[sessionsnap]   Size: ${(encrypted.length / 1024).toFixed(1)} KB (encrypted)`);
        const outPath = resolve(opts.out || `${opts.profile}.enc`);
        await writeFile(outPath, encrypted);
      }
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('import')
  .description('Import an encrypted session bundle (from export)')
  .requiredOption('--profile <name>', 'Profile name to import into')
  .requiredOption('--key <passphrase>', 'Decryption passphrase (or use SESSIONSNAP_KEY env var)')
  .option('--file <path>', 'Input .enc file path')
  .option('--stdin', 'Read base64 from stdin')
  .action(async (opts) => {
    try {
      const passphrase = opts.key || process.env.SESSIONSNAP_KEY;
      if (!passphrase) {
        console.error('[sessionsnap] Error: --key or SESSIONSNAP_KEY env var is required.');
        process.exit(1);
      }

      let encrypted;

      if (opts.stdin) {
        // Read base64 from stdin
        const chunks = [];
        for await (const chunk of process.stdin) {
          chunks.push(chunk);
        }
        const base64 = Buffer.concat(chunks).toString('utf-8').trim();
        encrypted = Buffer.from(base64, 'base64');
      } else if (opts.file) {
        const filePath = resolve(opts.file);
        encrypted = await readFile(filePath);
      } else {
        console.error('[sessionsnap] Error: --file or --stdin is required.');
        process.exit(1);
      }

      console.log(`[sessionsnap] Decrypting bundle...`);
      const plaintext = decrypt(encrypted, passphrase);
      const bundle = JSON.parse(plaintext);

      console.log(`[sessionsnap] Importing into profile "${opts.profile}"...`);
      await importBundle(opts.profile, bundle);

      const actionCount = Object.keys(bundle.actions || {}).length;
      const recordingCount = Object.keys(bundle.recordings || {}).length;
      console.log(`[sessionsnap] Imported: snapshot ✓  recordings: ${recordingCount}  action files: ${actionCount}`);
      console.log(`[sessionsnap] Profile "${opts.profile}" is ready.`);
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('schema')
  .description('Extract or display field schema from a recording for parametric replay')
  .requiredOption('--profile <name>', 'Profile name')
  .requiredOption('--name <recordingName>', 'Recording name')
  .option('--locale <locale>', 'Default locale hint (e.g. tr, en, de)', 'en')
  .option('--json', 'Output as JSON')
  .action(async (opts) => {
    try {
      // Check if schema already exists
      let schema = await loadSchema(opts.profile, opts.name);
      if (!schema) {
        // Extract from recording
        const actions = await loadRecordingByName(opts.profile, opts.name);
        schema = extractSchema(actions, opts.name, { locale: opts.locale });
        await saveSchema(opts.profile, opts.name, schema);
        console.log(`[sessionsnap] Schema extracted: ${schema.fields.length} field(s)`);
      } else {
        console.log(`[sessionsnap] Loaded existing schema: ${schema.fields.length} field(s)`);
      }

      if (opts.json) {
        console.log(JSON.stringify(schema, null, 2));
      } else {
        const c = { bold: (s) => `\x1b[1m${s}\x1b[0m`, dim: (s) => `\x1b[2m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`, magenta: (s) => `\x1b[35m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m` };
        console.log(`\n${c.bold(`[sessionsnap] Schema for "${opts.name}" (${schema.fields.length} fields, locale: ${schema.locale}):`)}\n`);
        for (let i = 0; i < schema.fields.length; i++) {
          const f = schema.fields[i];
          const num = c.dim(`${i + 1}.`);
          const typeBadge = f.type === 'file' ? c.yellow('[file]') : f.type === 'select' ? c.magenta('[select]') : c.cyan(`[${f.inputType || 'text'}]`);
          const nameStr = f.name ? c.bold(f.name) : c.dim('(unnamed)');
          console.log(`  ${num} ${typeBadge} ${nameStr}  ${c.green(f.fakerMethod || '—')}`);
          console.log(`     ${c.dim(`selector: ${f.selector}`)}`);
          if (f.label) console.log(`     ${c.dim(`label: "${f.label}"`)}`);
          if (f.originalValue) console.log(`     ${c.dim(`original: "${f.originalValue}"`)}`);
          if (f.originalFileNames?.length) console.log(`     ${c.dim(`files: ${f.originalFileNames.join(', ')}`)}`);
          if (f.constraints) console.log(`     ${c.dim(`constraints: ${JSON.stringify(f.constraints)}`)}`);
          if (f.options) console.log(`     ${c.dim(`options: ${f.options.length} choice(s)`)}`);
          console.log();
        }
      }
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('ui')
  .description('Launch the SessionSnap web dashboard')
  .option('--port <port>', 'Port number (random if not specified)', parseInt)
  .option('--no-browser', 'Do not open the browser automatically')
  .action(async (opts) => {
    try {
      const { startServer } = await import('../src/ui/server.js');
      await startServer({ port: opts.port, noBrowser: opts.browser === false });
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

program
  .command('replay')
  .description('Replay previously recorded actions on a saved session')
  .option('--runner <runner>', 'Browser runner: puppeteer or playwright (auto-detected from profile)')
  .requiredOption('--profile <name>', 'Profile name to load')
  .option('--name <recordingName>', 'Recording name to replay (from recordings.json)')
  .option('--file <name>', 'Specific actions JSON file to replay (defaults to latest)')
  .option('--speed <multiplier>', 'Playback speed multiplier (default: 1)', parseFloat, 1)
  .option('--headless', 'Run in headless mode')
  .option('--bail', 'Stop replay immediately on first failure (fail fast)')
  .option('--visual', 'Show a visual mouse cursor during replay')
  .option('--mock', 'Use FakerJS to generate random mock data for input fields')
  .option('--data <file>', 'Use a custom CSV/JSON file as data source for input fields')
  .option('--locale <locale>', 'FakerJS locale (e.g. tr, en, de)', 'en')
  .option('--iterations <n>', 'Number of replay iterations', parseInt)
  .action(async (opts) => {
    try {
      const runner = await resolveRunner(opts.profile, opts.runner);

      // Determine recording name (required for mock/data)
      const recordingName = opts.name || null;

      let actions;
      if (opts.name) {
        actions = await loadRecordingByName(opts.profile, opts.name);
      } else {
        actions = await loadActions(opts.profile, opts.file);
      }
      console.log(`[sessionsnap] Loaded ${actions.length} actions.`);

      // --- Resolve mock values ---
      let mockValuesList = [null]; // default: single run, no mock
      let iterations = opts.iterations || 1;

      if (opts.mock || opts.data) {
        if (!recordingName) {
          throw new Error('--name is required when using --mock or --data. Use: replay --name <name> --mock');
        }

        // Ensure schema exists
        let schema = await loadSchema(opts.profile, recordingName);
        if (!schema) {
          console.log('[sessionsnap] No schema found, extracting from recording...');
          schema = extractSchema(actions, recordingName, { locale: opts.locale });
          await saveSchema(opts.profile, recordingName, schema);
          console.log(`[sessionsnap] Schema extracted: ${schema.fields.length} field(s)`);
        }

        if (opts.data) {
          // Custom data file
          const { loadAndMatchData } = await import('../src/core/data-loader.js');
          mockValuesList = await loadAndMatchData(opts.data, schema);
          if (!opts.iterations) {
            iterations = mockValuesList.length;
          }
        } else {
          // FakerJS mock
          const { generateMockValues } = await import('../src/core/faker-fill.js');
          // Generate one set per iteration
          const count = opts.iterations || 1;
          mockValuesList = [];
          for (let n = 0; n < count; n++) {
            mockValuesList.push(await generateMockValues(schema, { locale: opts.locale }));
          }
          iterations = count;
        }
      }

      // --- Run replay iterations ---
      for (let iter = 0; iter < iterations; iter++) {
        // Cycle through data rows if iterations > rows
        const mockValues = mockValuesList[iter % mockValuesList.length] || null;

        if (iterations > 1) {
          console.log(`\n[sessionsnap] ═══ Iteration ${iter + 1}/${iterations} ═══`);
        }

        const replayOpts = {
          profile: opts.profile,
          speed: opts.speed,
          headed: !opts.headless,
          bail: opts.bail || false,
          visual: opts.visual || false,
          mockValues,
        };

        if (runner === 'puppeteer') {
          const { replay } = await import('../src/puppeteer/replay.js');
          await replay(actions, replayOpts);
        } else {
          const { replay } = await import('../src/playwright/replay.js');
          await replay(actions, replayOpts);
        }
      }

      if (iterations > 1) {
        console.log(`\n[sessionsnap] All ${iterations} iterations completed.`);
      }
    } catch (err) {
      console.error(`[sessionsnap] Error: ${err.message}`);
      process.exit(1);
    }
  });

function validateRunner(runner) {
  if (!['puppeteer', 'playwright'].includes(runner)) {
    console.error(`[sessionsnap] Invalid runner: "${runner}". Use puppeteer or playwright.`);
    process.exit(1);
  }
}

/**
 * Resolve URL for open/record commands.
 * If a URL is explicitly given, use it. Otherwise fall back to snapshot's startUrl.
 *
 * @param {string|undefined} url - The URL argument (undefined if not passed)
 * @param {string} profile
 * @returns {Promise<string>} resolved URL
 */
async function resolveUrl(url, profile) {
  if (url) return url;
  try {
    const snap = await loadSnapshot(profile);
    const fallback = snap.meta?.startUrl;
    if (fallback) {
      console.log(`[sessionsnap] No URL provided, using snapshot startUrl: ${fallback}`);
      return fallback;
    }
  } catch { /* snapshot not found */ }
  throw new Error('No URL provided and no startUrl found in snapshot. Please specify a URL.');
}

/**
 * Resolve fullscreen mode for open/record commands.
 * If --fullscreen is explicitly given, use it. Otherwise fall back to snapshot's meta.fullscreen.
 *
 * @param {boolean|undefined} explicit - The --fullscreen flag (undefined if not passed)
 * @param {string} profile
 * @returns {Promise<boolean>} resolved fullscreen flag
 */
async function resolveFullscreen(explicit, profile) {
  if (explicit) return true;
  try {
    const snap = await loadSnapshot(profile);
    if (snap.meta?.fullscreen) {
      console.log('[sessionsnap] Fullscreen mode detected from capture profile.');
      return true;
    }
  } catch { /* snapshot not found */ }
  return false;
}

/**
 * Resolve runner for commands that operate on existing profiles.
 * - If --runner is not given, auto-detect from snapshot.meta.runner (defaults to puppeteer).
 * - If --runner is given but differs from the captured runner, show a warning.
 *
 * @param {string} profile
 * @param {string|undefined} explicitRunner - The --runner value (undefined if not passed)
 * @returns {Promise<string>} resolved runner name
 */
async function resolveRunner(profile, explicitRunner) {
  let snapshotRunner = null;
  try {
    const snap = await loadSnapshot(profile);
    snapshotRunner = snap.meta?.runner || null;
  } catch {
    // Snapshot not found — can't auto-detect
  }

  if (!explicitRunner) {
    // Auto-detect from snapshot
    const runner = snapshotRunner || 'puppeteer';
    if (snapshotRunner) {
      console.log(`[sessionsnap] Auto-detected runner: ${runner} (from snapshot)`);
    }
    return runner;
  }

  validateRunner(explicitRunner);

  if (snapshotRunner && explicitRunner !== snapshotRunner) {
    console.warn(
      `\x1b[33m[sessionsnap] Warning: This profile was captured with "${snapshotRunner}" but you are using "${explicitRunner}".` +
      `\n             Session data (userDataDir) may not be compatible across runners.\x1b[0m`
    );
  }

  return explicitRunner;
}

// Clean up DB connections after each command so the process can exit
program.hook('postAction', async () => {
  await closeDb();
});

program.parse();
