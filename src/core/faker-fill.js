/**
 * FakerJS Mock Data Generator
 *
 * Takes a schema (from schema.js) and generates mock values using @faker-js/faker.
 * Produces a mockValues map keyed by actionIndex for use in the replayer.
 */

/**
 * Dynamically import @faker-js/faker with the requested locale.
 * Falls back to English if the locale module is not available.
 *
 * @param {string} [locale='en']
 * @returns {Promise<import('@faker-js/faker').Faker>}
 */
async function loadFaker(locale = 'en') {
  try {
    // Try locale-specific import first
    if (locale && locale !== 'en') {
      try {
        const mod = await import(`@faker-js/faker/locale/${locale}`);
        return mod.faker || mod.default?.faker || mod.default;
      } catch {
        console.log(`[sessionsnap] Locale "${locale}" not found, falling back to English.`);
      }
    }
    const mod = await import('@faker-js/faker');
    return mod.faker || mod.default?.faker || mod.default;
  } catch (err) {
    throw new Error(
      `@faker-js/faker is required for mock data generation. Install it with:\n` +
      `  npm install @faker-js/faker\n\n` +
      `Original error: ${err.message}`,
    );
  }
}

/**
 * Resolve a dotted faker method path (e.g. "person.firstName") to the actual function.
 *
 * @param {import('@faker-js/faker').Faker} faker
 * @param {string} methodPath - e.g. "person.firstName", "internet.email"
 * @returns {Function|null}
 */
function resolveFakerMethod(faker, methodPath) {
  const parts = methodPath.split('.');
  let obj = faker;
  for (const part of parts) {
    if (obj == null) return null;
    obj = obj[part];
  }
  return typeof obj === 'function' ? obj.bind(faker[parts[0]]) : null;
}

/**
 * Generate a single mock value for a schema field.
 *
 * @param {import('@faker-js/faker').Faker} faker
 * @param {object} field - schema field object
 * @returns {string} generated value
 */
function generateFieldValue(faker, field) {
  // --- select: pick random from options ---
  if (field.type === 'select' && field.options && field.options.length > 0) {
    const option = faker.helpers.arrayElement(field.options);
    return option.value;
  }

  // --- file: skip (handled by replayer/data-loader) ---
  if (field.type === 'file') {
    return null;
  }

  // --- input: use fakerMethod ---
  const fn = resolveFakerMethod(faker, field.fakerMethod);
  if (!fn) {
    console.log(`[sessionsnap] Warning: faker method "${field.fakerMethod}" not found, using lorem.word()`);
    return faker.lorem.word();
  }

  let value;
  try {
    // Pass constraints where applicable
    if (field.fakerMethod === 'number.int') {
      const opts = {};
      if (field.constraints?.min != null) opts.min = Number(field.constraints.min);
      if (field.constraints?.max != null) opts.max = Number(field.constraints.max);
      value = String(fn(Object.keys(opts).length > 0 ? opts : { min: 1, max: 999 }));
    } else if (field.fakerMethod === 'number.float') {
      const opts = { precision: 0.01 };
      if (field.constraints?.min != null) opts.min = Number(field.constraints.min);
      if (field.constraints?.max != null) opts.max = Number(field.constraints.max);
      value = String(fn(opts));
    } else if (field.fakerMethod === 'date.past' || field.fakerMethod === 'date.future' || field.fakerMethod === 'date.birthdate') {
      const date = fn();
      // Format as ISO date string (YYYY-MM-DD) for date inputs
      if (field.inputType === 'date' || field.inputType === 'datetime-local') {
        value = date instanceof Date ? date.toISOString().split('T')[0] : String(date);
      } else if (field.inputType === 'time') {
        value = date instanceof Date ? date.toISOString().split('T')[1].slice(0, 5) : String(date);
      } else {
        value = date instanceof Date ? date.toISOString().split('T')[0] : String(date);
      }
    } else if (field.fakerMethod === 'finance.amount') {
      value = fn({ min: 1, max: 10000, dec: 2 });
    } else {
      value = String(fn());
    }
  } catch {
    value = faker.lorem.word();
  }

  // Enforce maxLength constraint
  if (field.constraints?.maxLength && value.length > field.constraints.maxLength) {
    value = value.slice(0, field.constraints.maxLength);
  }

  return value;
}

/**
 * Generate mock values for all fields in a schema.
 *
 * Returns a map: { [actionIndex]: { value, filePaths? } }
 * The replayer uses actionIndex to know which action to override.
 *
 * @param {object} schema - schema object from schema.js
 * @param {object} [options]
 * @param {string} [options.locale='en']
 * @returns {Promise<Object.<number, {value?: string, filePaths?: string[]}>>}
 */
export async function generateMockValues(schema, { locale } = {}) {
  const effectiveLocale = locale || schema.locale || 'en';
  const faker = await loadFaker(effectiveLocale);

  const mockValues = {};

  for (const field of schema.fields) {
    if (field.type === 'file') {
      // File fields: include filePaths from schema (user must have edited them)
      if (field.filePaths && field.filePaths.length > 0) {
        mockValues[field.actionIndex] = { filePaths: field.filePaths };
      }
      continue;
    }

    const value = generateFieldValue(faker, field);
    if (value != null) {
      mockValues[field.actionIndex] = { value };
    }
  }

  return mockValues;
}
