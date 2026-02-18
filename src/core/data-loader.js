/**
 * Custom Data Loader — CSV / JSON
 *
 * Loads user-provided data files and maps them to schema fields for parametric replay.
 * Supports JSON (array of objects or single object) and CSV (header + rows).
 */

import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';

/**
 * Parse a simple CSV string into an array of objects.
 * Handles quoted fields (double-quote) and embedded commas.
 *
 * @param {string} text - raw CSV content
 * @returns {Array<Object>}
 */
function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = parseCSVLine(lines[0]);
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const values = parseCSVLine(lines[i]);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j].trim()] = (values[j] || '').trim();
    }
    rows.push(obj);
  }
  return rows;
}

/**
 * Parse a single CSV line respecting double-quoted fields.
 * @param {string} line
 * @returns {string[]}
 */
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuote = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++; // skip escaped quote
        } else {
          inQuote = false;
        }
      } else {
        current += ch;
      }
    } else {
      if (ch === '"') {
        inQuote = true;
      } else if (ch === ',') {
        result.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
  }
  result.push(current);
  return result;
}

/**
 * Load and parse a data file (CSV or JSON).
 *
 * @param {string} filePath - path to CSV or JSON file
 * @returns {Promise<Array<Object>>} array of row objects
 */
export async function loadDataFile(filePath) {
  const absPath = resolve(filePath);
  let content;
  try {
    content = await readFile(absPath, 'utf-8');
  } catch (err) {
    throw new Error(`Cannot read data file: ${absPath}\n  ${err.message}`);
  }

  const ext = extname(absPath).toLowerCase();

  if (ext === '.json') {
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch (err) {
      throw new Error(`Invalid JSON in data file: ${absPath}\n  ${err.message}`);
    }
    // Accept single object or array
    if (Array.isArray(parsed)) return parsed;
    if (typeof parsed === 'object' && parsed !== null) return [parsed];
    throw new Error(`Data file must contain a JSON object or array: ${absPath}`);
  }

  if (ext === '.csv') {
    const rows = parseCSV(content);
    if (rows.length === 0) {
      throw new Error(`CSV data file is empty or has no data rows: ${absPath}`);
    }
    return rows;
  }

  throw new Error(`Unsupported data file format "${ext}". Use .json or .csv`);
}

/**
 * Match a data row's keys to schema fields and produce a mockValues map.
 *
 * Matching priority:
 *   1. field.name exact match (case-insensitive)
 *   2. selector's name= attribute match
 *   3. field.label case-insensitive match
 *
 * @param {Object} row - single data row { key: value }
 * @param {object} schema - schema object from schema.js
 * @returns {Object.<number, {value?: string, filePaths?: string[]}>} mockValues keyed by actionIndex
 */
export function matchRowToSchema(row, schema) {
  const mockValues = {};
  const rowKeys = Object.keys(row);

  // Build lookup maps (lowercase key → original key)
  const rowKeyLower = {};
  for (const k of rowKeys) {
    rowKeyLower[k.toLowerCase()] = k;
  }

  for (const field of schema.fields) {
    let matchedKey = null;

    // 1. Match by field.name (exact, case-insensitive)
    if (field.name) {
      const lk = field.name.toLowerCase();
      if (rowKeyLower[lk] !== undefined) {
        matchedKey = rowKeyLower[lk];
      }
    }

    // 2. Match by selector's name= attribute
    if (!matchedKey && field.selector) {
      const nameMatch = field.selector.match(/\[name=['"]?([^'"\]]+)['"]?\]/);
      if (nameMatch) {
        const selectorName = nameMatch[1].toLowerCase();
        if (rowKeyLower[selectorName] !== undefined) {
          matchedKey = rowKeyLower[selectorName];
        }
      }
    }

    // 3. Match by label (case-insensitive)
    if (!matchedKey && field.label) {
      const lk = field.label.toLowerCase();
      if (rowKeyLower[lk] !== undefined) {
        matchedKey = rowKeyLower[lk];
      }
    }

    if (matchedKey == null) continue;

    const rawValue = row[matchedKey];

    // Handle file fields
    if (field.type === 'file') {
      let filePaths;
      if (Array.isArray(rawValue)) {
        filePaths = rawValue;
      } else if (typeof rawValue === 'string' && rawValue.includes('|')) {
        // CSV pipe-separated paths
        filePaths = rawValue.split('|').map((p) => p.trim()).filter(Boolean);
      } else if (typeof rawValue === 'string' && rawValue.trim()) {
        filePaths = [rawValue.trim()];
      } else {
        continue;
      }
      mockValues[field.actionIndex] = { filePaths };
    } else {
      // Regular input/select
      mockValues[field.actionIndex] = { value: String(rawValue) };
    }
  }

  return mockValues;
}

/**
 * Load data file and produce an array of mockValues maps (one per row).
 *
 * @param {string} filePath - path to CSV or JSON file
 * @param {object} schema - schema object from schema.js
 * @returns {Promise<Array<Object>>} array of mockValues maps
 */
export async function loadAndMatchData(filePath, schema) {
  const rows = await loadDataFile(filePath);
  console.log(`[sessionsnap] Loaded ${rows.length} row(s) from ${filePath}`);

  const results = [];
  for (const row of rows) {
    results.push(matchRowToSchema(row, schema));
  }
  return results;
}
