/**
 * Schema Extraction Engine
 *
 * Analyses recorded actions to infer a field schema for parametric replay.
 * Produces a JSON schema that maps input fields to FakerJS methods.
 *
 * Priority order for type detection:
 *   1. inputType direct mapping (email → internet.email, tel → phone.number …)
 *   2. autocomplete attribute (given-name, family-name, street-address …)
 *   3. name / placeholder / label heuristics
 *   4. value pattern analysis (email regex, phone regex, date format …)
 *   5. Fallback: lorem.word()
 */

// ---------- 1. inputType → fakerMethod direct map ----------
const INPUT_TYPE_MAP = {
  email: 'internet.email',
  tel: 'phone.number',
  url: 'internet.url',
  number: 'number.int',
  date: 'date.past',
  'datetime-local': 'date.past',
  time: 'date.past',
  month: 'date.past',
  week: 'date.past',
  color: 'internet.color',
  password: 'internet.password',
};

// ---------- 2. autocomplete → fakerMethod map ----------
const AUTOCOMPLETE_MAP = {
  'given-name': 'person.firstName',
  'family-name': 'person.lastName',
  'name': 'person.fullName',
  'additional-name': 'person.middleName',
  'honorific-prefix': 'person.prefix',
  'honorific-suffix': 'person.suffix',
  'nickname': 'internet.username',
  'username': 'internet.username',
  'email': 'internet.email',
  'new-password': 'internet.password',
  'current-password': 'internet.password',
  'organization': 'company.name',
  'organization-title': 'person.jobTitle',
  'street-address': 'location.streetAddress',
  'address-line1': 'location.streetAddress',
  'address-line2': 'location.secondaryAddress',
  'address-level2': 'location.city',
  'address-level1': 'location.state',
  'country': 'location.country',
  'country-name': 'location.country',
  'postal-code': 'location.zipCode',
  'cc-name': 'person.fullName',
  'cc-number': 'finance.creditCardNumber',
  'cc-exp': 'date.future',
  'cc-csc': 'finance.creditCardCVV',
  'tel': 'phone.number',
  'tel-national': 'phone.number',
  'url': 'internet.url',
  'bday': 'date.birthdate',
  'sex': 'person.sex',
};

// ---------- 3. name / placeholder / label keyword → fakerMethod ----------
const KEYWORD_MAP = [
  // Person
  { pattern: /\b(first.?name|given.?name|ad[iı]?\b|isim)\b/i, method: 'person.firstName' },
  { pattern: /\b(last.?name|family.?name|sur.?name|soyad[iı]?)\b/i, method: 'person.lastName' },
  { pattern: /\b(full.?name|display.?name|ad.?soyad)\b/i, method: 'person.fullName' },
  { pattern: /\b(middle.?name)\b/i, method: 'person.middleName' },
  { pattern: /\b(user.?name|nick.?name|kullan[iı]c[iı])\b/i, method: 'internet.username' },

  // Contact
  { pattern: /\b(e.?mail|eposta|e.?posta)\b/i, method: 'internet.email' },
  { pattern: /\b(phone|tel|telefon|gsm|cep)\b/i, method: 'phone.number' },

  // Address
  { pattern: /\b(street|sokak|cadde|adres)\b/i, method: 'location.streetAddress' },
  { pattern: /\b(city|[şs]ehir|il\b)\b/i, method: 'location.city' },
  { pattern: /\b(state|eyalet|il[çc]e)\b/i, method: 'location.state' },
  { pattern: /\b(zip|postal|posta.?kodu)\b/i, method: 'location.zipCode' },
  { pattern: /\b(country|[üu]lke)\b/i, method: 'location.country' },
  { pattern: /\b(address|adres)\b/i, method: 'location.streetAddress' },

  // Company / Work
  { pattern: /\b(company|firma|[şs]irket|kurulu[şs]|organizasyon)\b/i, method: 'company.name' },
  { pattern: /\b(job.?title|pozisyon|unvan|g[öo]rev)\b/i, method: 'person.jobTitle' },

  // Internet
  { pattern: /\b(website|web.?site|url|link)\b/i, method: 'internet.url' },
  { pattern: /\b(password|parola|[şs]ifre)\b/i, method: 'internet.password' },

  // Finance
  { pattern: /\b(credit.?card|kart.?no|kart.?numar)\b/i, method: 'finance.creditCardNumber' },
  { pattern: /\b(cvv|cvc|g[üu]venlik.?kodu)\b/i, method: 'finance.creditCardCVV' },
  { pattern: /\b(iban)\b/i, method: 'finance.iban' },
  { pattern: /\b(price|fiyat|tutar|amount|miktar)\b/i, method: 'finance.amount' },

  // Date / Age
  { pattern: /\b(birth|do[ğg]um|bday)\b/i, method: 'date.birthdate' },
  { pattern: /\b(age|ya[şs])\b/i, method: 'number.int' },
  { pattern: /\b(date|tarih)\b/i, method: 'date.past' },

  // Misc
  { pattern: /\b(description|a[çc][iı]klama|note|not|mesaj|message|comment|yorum)\b/i, method: 'lorem.sentences' },
  { pattern: /\b(title|ba[şs]l[iı]k|konu|subject)\b/i, method: 'lorem.sentence' },
  { pattern: /\b(search|ara|arama)\b/i, method: 'lorem.word' },
  { pattern: /\b(quantity|adet|miktar|say[iı])\b/i, method: 'number.int' },
];

// ---------- 4. Value pattern analysis ----------
const VALUE_PATTERNS = [
  { regex: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, method: 'internet.email' },
  { regex: /^\+?\d[\d\s\-().]{6,}$/, method: 'phone.number' },
  { regex: /^https?:\/\//, method: 'internet.url' },
  { regex: /^\d{4}[-/]\d{2}[-/]\d{2}/, method: 'date.past' },
  { regex: /^\d{2}[-/.]\d{2}[-/.]\d{4}/, method: 'date.past' },
  { regex: /^\d+$/, method: 'number.int' },
  { regex: /^\d+[.,]\d+$/, method: 'number.float' },
];

/**
 * Infer the fakerMethod for a single field based on the priority chain.
 *
 * @param {object} field - enriched action object (input/select/file)
 * @returns {string} fakerMethod
 */
function inferFakerMethod(field) {
  // 1. inputType direct
  if (field.inputType && INPUT_TYPE_MAP[field.inputType]) {
    return INPUT_TYPE_MAP[field.inputType];
  }

  // 2. autocomplete
  if (field.autocomplete && AUTOCOMPLETE_MAP[field.autocomplete]) {
    return AUTOCOMPLETE_MAP[field.autocomplete];
  }

  // 3. name / placeholder / label / ariaLabel heuristics
  const textHints = [field.name, field.placeholder, field.label, field.ariaLabel].filter(Boolean).join(' ');
  if (textHints) {
    for (const kw of KEYWORD_MAP) {
      if (kw.pattern.test(textHints)) {
        return kw.method;
      }
    }
  }

  // 4. value pattern analysis (skip for password)
  if (field.value && field.value !== '***') {
    for (const vp of VALUE_PATTERNS) {
      if (vp.regex.test(field.value)) {
        return vp.method;
      }
    }
  }

  // 5. Textarea → lorem.sentences
  if (field.tag === 'textarea') {
    return 'lorem.sentences';
  }

  // 6. Fallback
  return 'lorem.word';
}

/**
 * Extract a field schema from an array of recorded actions.
 *
 * @param {Array} actions - recorded actions array
 * @param {string} recordingName - name of the recording
 * @param {object} [options]
 * @param {string} [options.locale='en'] - default locale hint
 * @returns {object} schema object ready to be saved as JSON
 */
export function extractSchema(actions, recordingName, { locale = 'en' } = {}) {
  const fields = [];
  const seen = new Set(); // deduplicate by selector

  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];

    if (action.type === 'input') {
      // Skip passwords — we can't/shouldn't mock them meaningfully
      if (action.inputType === 'password') continue;
      // Deduplicate by selector (keep last occurrence for value)
      const key = action.selector;
      if (seen.has(key)) {
        // Update existing field with latest value
        const existing = fields.find((f) => f.selector === key);
        if (existing) {
          existing.originalValue = action.value;
          existing.actionIndex = i;
        }
        continue;
      }
      seen.add(key);

      const fakerMethod = inferFakerMethod(action);
      const field = {
        actionIndex: i,
        selector: action.selector,
        type: 'input',
        inputType: action.inputType || 'text',
        fakerMethod,
        originalValue: action.value,
      };
      if (action.name) field.name = action.name;
      if (action.label) field.label = action.label;
      if (action.placeholder) field.placeholder = action.placeholder;
      if (action.ariaLabel) field.ariaLabel = action.ariaLabel;
      if (action.autocomplete) field.autocomplete = action.autocomplete;

      // Constraints
      const constraints = {};
      if (action.minLength > 0) constraints.minLength = action.minLength;
      if (action.maxLength > 0 && action.maxLength < 524288) constraints.maxLength = action.maxLength;
      if (action.min !== undefined && action.min !== '') constraints.min = action.min;
      if (action.max !== undefined && action.max !== '') constraints.max = action.max;
      if (action.required) constraints.required = true;
      if (action.pattern) constraints.pattern = action.pattern;
      if (Object.keys(constraints).length > 0) field.constraints = constraints;

      fields.push(field);
    } else if (action.type === 'select') {
      const key = action.selector;
      if (seen.has(key)) continue;
      seen.add(key);

      const field = {
        actionIndex: i,
        selector: action.selector,
        type: 'select',
        fakerMethod: 'helpers.arrayElement',
        originalValue: action.value,
      };
      if (action.name) field.name = action.name;
      if (action.label) field.label = action.label;
      if (action.options) field.options = action.options;
      if (action.required) field.required = true;

      fields.push(field);
    } else if (action.type === 'file') {
      const key = action.selector;
      if (seen.has(key)) continue;
      seen.add(key);

      const field = {
        actionIndex: i,
        selector: action.selector,
        type: 'file',
        originalFileNames: action.fileNames || [],
        filePaths: [], // to be filled by user or data file
      };
      if (action.name) field.name = action.name;
      if (action.label) field.label = action.label;
      if (action.accept) field.accept = action.accept;
      if (action.multiple) field.multiple = true;

      fields.push(field);
    }
  }

  return {
    recording: recordingName,
    generatedAt: new Date().toISOString(),
    locale,
    fields,
  };
}
